"""Administrative API, installed explicitly by the application factory."""
import csv
import io
import re
import sqlite3
import zipfile
import zlib
from datetime import date
from functools import wraps
from urllib.parse import quote, unquote
from xml.etree.ElementTree import ParseError

from flask import g, jsonify, request, send_file
from openpyxl.utils.exceptions import InvalidFileException
from recurring_detection import detect_recurring
from transfer import export_data, import_data, transaction_key


def install_admin(app, db, auth, materialize, validate, fields):
    fields = tuple(fields)
    expected = ('type', 'date', 'category', 'amount', 'currency', 'account', 'note', 'description')
    if fields != expected:
        raise ValueError('Admin transaction fields must match the application transaction fields.')

    def admin_only(fn):
        @auth
        @wraps(fn)
        def wrapped(*args, **kwargs):
            first = db().execute('SELECT MIN(id) FROM users').fetchone()[0]
            if first is None or g.user['id'] != first:
                return jsonify(error='Admin access required.'), 403
            return fn(*args, **kwargs)
        return wrapped

    def selected_user(user_id):
        return db().execute('SELECT * FROM users WHERE id=?', (user_id,)).fetchone()

    def materialize_for(user):
        original = g.user
        try:
            g.user = user
            materialize(commit=False)
        finally:
            g.user = original

    def filename_for(user, fmt):
        return f"{quote(user['userid'], safe='')}_{date.today().isoformat()}.{fmt}"

    def import_for(user, upload):
        connection = db()
        rows = import_data(upload, fields)
        try:
            connection.execute('BEGIN IMMEDIATE')
            materialize_for(user)
            existing = {transaction_key(fields, row) for row in connection.execute(
                'SELECT type,date,category,amount,currency,account,note,description '
                'FROM transactions WHERE user_id=?', (user['id'],))}
            imported = duplicates = 0
            inserted = []
            for number, row in enumerate(rows, 2):
                try:
                    values = tuple(validate(row))
                except (ValueError, TypeError) as error:
                    raise ValueError(f'Invalid row {number}: {error}') from error
                key = transaction_key(fields, values)
                if key in existing:
                    duplicates += 1
                    continue
                cursor = connection.execute('INSERT INTO transactions '
                    '(user_id,type,date,category,amount,currency,account,note,description) '
                    'VALUES (?,?,?,?,?,?,?,?,?)', (user['id'], *values))
                inserted.append(cursor.lastrowid)
                existing.add(key)
                imported += 1
            detected = detect_recurring(connection, user['id'], inserted)
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        return {'imported': imported, 'duplicates': duplicates, 'recurring_detected': detected}

    import_errors = (ValueError, TypeError, UnicodeError, csv.Error, zipfile.BadZipFile,
                     KeyError, IndexError, OSError, EOFError, ParseError, InvalidFileException, zlib.error)


    @app.get('/api/admin/users')
    @admin_only
    def admin_users():
        rows = db().execute('SELECT id,name,userid,email,phone,status,country,currency FROM users ORDER BY id').fetchall()
        return jsonify([dict(row) for row in rows])

    @app.post('/api/admin/users/<int:user_id>/status')
    @admin_only
    def admin_user_status(user_id):
        data = request.get_json(silent=True)
        status = data.get('status') if isinstance(data, dict) else None
        if status not in ('active', 'blocked', 'blacklisted'):
            return jsonify(error='Status must be active, blocked or blacklisted.'), 400
        if user_id == g.user['id']:
            return jsonify(error='Cannot modify your own account.'), 403
        connection = db()
        try:
            connection.execute('BEGIN IMMEDIATE')
            user = selected_user(user_id)
            if user is None:
                connection.rollback()
                return jsonify(error='User not found.'), 404
            if user['status'] == 'blacklisted' and status != 'blacklisted':
                connection.rollback()
                return jsonify(error='Blacklisted accounts cannot be reactivated or blocked.'), 409
            if user['status'] != status:
                if status == 'blacklisted':
                    connection.execute('INSERT INTO blacklist (user_id,userid,email,phone) VALUES (?,?,?,?)',
                                       (user_id, user['userid'], user['email'], user['phone']))
                connection.execute('UPDATE users SET status=?, session_version=session_version+1 WHERE id=?',
                                   (status, user_id))
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        return jsonify(ok=True, status=status)

    @app.delete('/api/admin/users/<int:user_id>')
    @admin_only
    def admin_delete_user(user_id):
        if user_id == g.user['id']:
            return jsonify(error='Cannot delete your own account.'), 403
        connection = db()
        try:
            connection.execute('BEGIN IMMEDIATE')
            if selected_user(user_id) is None:
                connection.rollback()
                return jsonify(error='User not found.'), 404
            connection.execute('UPDATE users SET session_version=session_version+1 WHERE id=?', (user_id,))
            connection.execute('DELETE FROM transactions WHERE user_id=?', (user_id,))
            connection.execute('DELETE FROM recurring WHERE user_id=?', (user_id,))
            connection.execute('DELETE FROM blacklist WHERE user_id=?', (user_id,))
            connection.execute('DELETE FROM users WHERE id=?', (user_id,))
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        return jsonify(ok=True)

    @app.get('/api/admin/users/<int:user_id>/export')
    @admin_only
    def admin_export(user_id):
        fmt = request.args.get('format', 'csv').lower()
        if fmt not in ('csv', 'xlsx'):
            return jsonify(error='Format must be csv or xlsx.'), 400
        user = selected_user(user_id)
        if user is None:
            return jsonify(error='User not found.'), 404
        connection = db()
        try:
            connection.execute('BEGIN IMMEDIATE')
            materialize_for(user)
            rows = connection.execute('SELECT type,date,category,amount,currency,account,note,description '
                                      'FROM transactions WHERE user_id=? ORDER BY date,id', (user_id,)).fetchall()
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        content, mimetype = export_data(fields, (tuple(row) for row in rows), fmt)
        return send_file(io.BytesIO(content), mimetype=mimetype, as_attachment=True,
                         download_name=filename_for(user, fmt))

    @app.post('/api/admin/export')
    @admin_only
    def admin_export_multiple():
        data = request.get_json(silent=True) or {}
        ids = data.get('user_ids') if isinstance(data, dict) else None
        fmt = data.get('format', 'csv') if isinstance(data, dict) else None
        if not isinstance(ids, list) or not ids or any(type(value) is not int or value <= 0 for value in ids):
            return jsonify(error='Select one or more users.'), 400
        if fmt not in ('csv', 'xlsx'):
            return jsonify(error='Format must be csv or xlsx.'), 400
        connection = db()
        output = io.BytesIO()
        try:
            connection.execute('BEGIN IMMEDIATE')
            with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
                for user_id in dict.fromkeys(ids):
                    user = selected_user(user_id)
                    if user is None:
                        raise ValueError(f'User {user_id} not found.')
                    materialize_for(user)
                    rows = connection.execute('SELECT type,date,category,amount,currency,account,note,description '
                                              'FROM transactions WHERE user_id=? ORDER BY date,id', (user_id,)).fetchall()
                    content, _ = export_data(fields, (tuple(row) for row in rows), fmt)
                    archive.writestr(filename_for(user, fmt), content)
            connection.commit()
        except ValueError as error:
            connection.rollback()
            return jsonify(error=str(error)), 400
        except Exception:
            connection.rollback()
            raise
        output.seek(0)
        return send_file(output, mimetype='application/zip', as_attachment=True,
                         download_name=f'user-exports_{date.today().isoformat()}.zip')

    @app.post('/api/admin/import')
    @admin_only
    def admin_import_multiple():
        uploads = request.files.getlist('files')
        if not uploads:
            return jsonify(error='Select one or more files.'), 400
        results = []
        for upload in uploads:
            name = upload.filename or ''
            result = {'filename': name}
            try:
                match = re.fullmatch(r'([^/\\]+)_(\d{4}-\d{2}-\d{2})\.(csv|xlsx)', name, re.IGNORECASE)
                if not match:
                    raise ValueError('Filename must be <userid>_<YYYY-MM-DD>.csv or .xlsx.')
                date.fromisoformat(match.group(2))
                encoded = match.group(1)
                userid = unquote(encoded, errors='strict')
                if quote(userid, safe='') != encoded:
                    raise ValueError('Invalid or non-canonical escaped user ID in filename.')
                user = db().execute('SELECT * FROM users WHERE userid=?', (userid,)).fetchone()
                if user is None:
                    raise ValueError('User ID in filename not found.')
                result.update(import_for(user, upload))
                result.update(userid=user['userid'], ok=True)
            except import_errors as error:
                result.update(ok=False, error=str(error))
            results.append(result)
        return jsonify(results=results)

    @app.post('/api/admin/users/<int:user_id>/import')
    @admin_only
    def admin_import(user_id):
        user = selected_user(user_id)
        if user is None:
            return jsonify(error='User not found.'), 404
        upload = request.files.get('file')
        if not upload or not upload.filename:
            return jsonify(error='A file is required.'), 400
        try:
            result = import_for(user, upload)
        except import_errors as error:
            return jsonify(error=f'Invalid import: {error}'), 400
        return jsonify(**result)

    @app.delete('/api/admin/users/<int:user_id>/data')
    @admin_only
    def admin_clear(user_id):
        if selected_user(user_id) is None:
            return jsonify(error='User not found.'), 404
        connection = db()
        try:
            connection.execute('BEGIN IMMEDIATE')
            connection.execute('DELETE FROM transactions WHERE user_id=?', (user_id,))
            connection.execute('DELETE FROM recurring WHERE user_id=?', (user_id,))
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        return jsonify(ok=True)

    @app.get('/api/admin/backup')
    @admin_only
    def admin_backup():
        destination = sqlite3.connect(':memory:')
        try:
            db().backup(destination)
            data = destination.serialize()
        finally:
            destination.close()
        return send_file(io.BytesIO(data), mimetype='application/vnd.sqlite3',
                         as_attachment=True, download_name='finance-backup.sqlite3')