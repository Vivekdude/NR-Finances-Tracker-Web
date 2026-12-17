"""Personal finance tracker: SQLite persistence and JSON API."""
import base64
import calendar
import csv
import io
import os
import secrets
import smtplib
import sqlite3
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from email.message import EmailMessage
from functools import wraps

from flask import Flask, Response, g, jsonify, request, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash

CURRENCIES = {'EUR', 'USD', 'INR', 'JPY', 'CNY', 'MYR', 'GBP', 'SGD', 'AED'}
CATEGORIES = {'Food', 'Groceries', 'Apparel', 'Household', 'Pets', 'Social Life', 'Transport', 'Culture', 'Beauty', 'Health', 'Education', 'Gift', 'Miscelaneous', 'Bad Debt', 'Taxes', 'Salary', 'Business', 'Investments', 'Other'}
ACCOUNTS = {'Cash', 'Credit Card', 'Bank Account', 'Gift Coupon'}
FIELDS = ('type', 'date', 'category', 'amount', 'currency', 'account', 'note', 'description')


def create_app(config=None):
    app = Flask(__name__, static_folder='static')
    os.makedirs(app.instance_path, exist_ok=True)
    app.config.update(DATABASE=os.path.join(app.instance_path, 'finance.sqlite3'),
                      SECRET_KEY=os.environ.get('SECRET_KEY'),
                      PERMANENT_SESSION_LIFETIME=timedelta(days=9),
                      SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE='Lax',
                      SESSION_COOKIE_SECURE=os.environ.get('COOKIE_SECURE') == '1',
                      MAX_CONTENT_LENGTH=10 * 1024 * 1024)
    if config:
        app.config.update(config)
    if not app.config['SECRET_KEY']:
        key_path = os.path.join(app.instance_path, 'secret.key')
        try:
            with open(key_path, 'x', encoding='utf-8') as key_file:
                key_file.write(secrets.token_hex(32))
        except FileExistsError:
            pass
        with open(key_path, encoding='utf-8') as key_file:
            app.config['SECRET_KEY'] = key_file.read()

    def db():
        if 'db' not in g:
            g.db = sqlite3.connect(app.config['DATABASE'], timeout=30)
            g.db.row_factory = sqlite3.Row
            g.db.execute('PRAGMA foreign_keys=ON')
        return g.db

    @app.teardown_appcontext
    def close_db(_error):
        connection = g.pop('db', None)
        if connection is not None:
            connection.close()

    with app.app_context():
        db().executescript('''
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY, name TEXT NOT NULL, userid TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL, email TEXT NOT NULL, address TEXT NOT NULL,
          country TEXT NOT NULL, currency TEXT NOT NULL, theme TEXT NOT NULL DEFAULT 'Light',
          session_version INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS recurring (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
          type TEXT NOT NULL, date TEXT NOT NULL, end_date TEXT NOT NULL, repeat TEXT NOT NULL,
          category TEXT NOT NULL, amount TEXT NOT NULL, currency TEXT NOT NULL, account TEXT NOT NULL,
          note TEXT NOT NULL, description TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS transactions (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
          type TEXT NOT NULL, date TEXT NOT NULL, category TEXT NOT NULL, amount TEXT NOT NULL,
          currency TEXT NOT NULL, account TEXT NOT NULL, note TEXT NOT NULL, description TEXT NOT NULL,
          recurring_id INTEGER REFERENCES recurring(id), UNIQUE(recurring_id, date));
        CREATE INDEX IF NOT EXISTS transaction_user_date ON transactions(user_id, date DESC, id DESC);
        ''')
        db().commit()

    def auth(fn):
        @wraps(fn)
        def wrapped(*args, **kwargs):
            user = db().execute('SELECT * FROM users WHERE id=?', (session.get('user_id'),)).fetchone()
            if not user or user['session_version'] != session.get('session_version'):
                session.clear()
                return jsonify(error='Please log in.'), 401
            g.user = user
            return fn(*args, **kwargs)
        return wrapped

    def public_user(user):
        return {key: user[key] for key in ('name', 'userid', 'email', 'address', 'country', 'currency', 'theme')}

    def login(user):
        session.clear()
        session.permanent = True
        session['user_id'] = user['id']
        session['session_version'] = user['session_version']

    def validate(data):
        kind = str(data.get('type', '')).strip().lower()
        kind = {'income': 'Income', 'expense': 'Expense', 'expenditure': 'Expense'}.get(kind)
        if not kind:
            raise ValueError('Type must be Income or Expense.')
        try:
            day = date.fromisoformat(str(data.get('date', ''))).isoformat()
            amount = Decimal(str(data.get('amount', '')))
            if not amount.is_finite() or amount <= 0 or amount > Decimal('999999999999') or amount.as_tuple().exponent < -2:
                raise ValueError()
        except (ValueError, InvalidOperation):
            raise ValueError('Enter a valid date and positive amount with at most two decimal places.')
        currency = str(data.get('currency', '')).upper()
        category, account = str(data.get('category', '')).strip(), str(data.get('account', '')).strip()
        if currency not in CURRENCIES or category not in CATEGORIES or account not in ACCOUNTS:
            raise ValueError('Invalid currency, category or account.')
        note, description = str(data.get('note', '')).strip(), str(data.get('description', '')).strip()
        if len(note) > 500 or len(description) > 5000:
            raise ValueError('Note or description is too long.')
        return (kind, day, category, format(amount.quantize(Decimal('.01')), 'f'), currency, account, note, description)

    def insert_transaction(values, recurring_id=None):
        db().execute('INSERT OR IGNORE INTO transactions (user_id,type,date,category,amount,currency,account,note,description,recurring_id) VALUES (?,?,?,?,?,?,?,?,?,?)', (g.user['id'], *values, recurring_id))

    def occurrence(start, frequency, n):
        if frequency in ('Day', 'Week'):
            return start + timedelta(days=n * (1 if frequency == 'Day' else 7))
        months = {'Month': 1, 'Quarter': 3, '6 months': 6, 'Year': 12}[frequency] * n
        index = start.year * 12 + start.month - 1 + months
        year, month = divmod(index, 12)
        return date(year, month + 1, min(start.day, calendar.monthrange(year, month + 1)[1]))

    def materialize():
        today = date.today()
        for rule in db().execute('SELECT * FROM recurring WHERE user_id=? AND date<=?', (g.user['id'], today.isoformat())).fetchall():
            start, end = date.fromisoformat(rule['date']), min(today, date.fromisoformat(rule['end_date']))
            n = 0
            while True:
                try:
                    day = occurrence(start, rule['repeat'], n)
                except (OverflowError, ValueError):
                    break
                if day > end:
                    break
                values = tuple(day.isoformat() if field == 'date' else rule[field] for field in FIELDS)
                insert_transaction(values, rule['id'])
                n += 1
        db().commit()

    @app.errorhandler(ValueError)
    def bad_value(error):
        return jsonify(error=str(error)), 400

    @app.get('/')
    def index():
        return send_from_directory(app.static_folder, 'index.html')

    @app.post('/api/auth/register')
    def register():
        data = request.get_json(silent=True) or {}
        values = [str(data.get(k, '')).strip() for k in ('name', 'userid', 'email', 'address', 'country', 'currency')]
        password = str(data.get('password', ''))
        if any(not x or len(x) > 255 for x in values) or len(password) < 8 or len(password) > 1024 or values[-1].upper() not in CURRENCIES or '@' not in values[2]:
            raise ValueError('Complete all fields, provide a valid email and use a password of at least 8 characters.')
        values[-1] = values[-1].upper()
        try:
            cursor = db().execute('INSERT INTO users (name,userid,email,address,country,currency,password_hash) VALUES (?,?,?,?,?,?,?)', (*values, generate_password_hash(password)))
            db().commit()
        except sqlite3.IntegrityError:
            return jsonify(error='User ID already exists.'), 409
        user = db().execute('SELECT * FROM users WHERE id=?', (cursor.lastrowid,)).fetchone()
        login(user)
        return jsonify(public_user(user)), 201

    @app.post('/api/auth/login')
    def authenticate():
        data = request.get_json(silent=True) or {}
        user = db().execute('SELECT * FROM users WHERE userid=?', (str(data.get('userid', '')).strip(),)).fetchone()
        if not user or not check_password_hash(user['password_hash'], str(data.get('password', ''))):
            return jsonify(error='Invalid user ID or password.'), 401
        login(user)
        return jsonify(public_user(user))

    @app.post('/api/auth/logout')
    @auth
    def logout():
        db().execute('UPDATE users SET session_version=session_version+1 WHERE id=?', (g.user['id'],))
        db().commit()
        session.clear()
        return jsonify(ok=True)

    @app.route('/api/me', methods=['GET', 'PUT'])
    @auth
    def me():
        if request.method == 'PUT':
            data = request.get_json(silent=True) or {}
            currency = str(data.get('currency', g.user['currency'])).upper()
            theme = str(data.get('theme', g.user['theme'])).capitalize()
            if currency not in CURRENCIES or theme not in {'Light', 'Dark', 'Vivid', 'Pride'}:
                raise ValueError('Invalid currency or theme.')
            db().execute('UPDATE users SET currency=?,theme=? WHERE id=?', (currency, theme, g.user['id']))
            db().commit()
            g.user = db().execute('SELECT * FROM users WHERE id=?', (g.user['id'],)).fetchone()
        return jsonify(public_user(g.user))

    @app.route('/api/transactions', methods=['GET', 'POST'])
    @auth
    def transactions():
        if request.method == 'POST':
            insert_transaction(validate(request.get_json(silent=True) or {}))
            db().commit()
            return jsonify(ok=True), 201
        materialize()
        try:
            limit = max(1, min(100, int(request.args.get('limit', 25))))
            offset = max(0, int(request.args.get('offset', 0)))
        except ValueError:
            raise ValueError('Invalid pagination.')
        rows = db().execute('SELECT id,type,date,category,amount,currency,account,note,description FROM transactions WHERE user_id=? ORDER BY date DESC,id DESC LIMIT ? OFFSET ?', (g.user['id'], limit, offset)).fetchall()
        return jsonify([dict(row) for row in rows])

    @app.route('/api/recurring', methods=['GET', 'POST'])
    @auth
    def recurring():
        if request.method == 'GET':
            materialize()
            return jsonify([dict(r) for r in db().execute('SELECT id,type,date,end_date,repeat,category,amount,currency,account,note,description FROM recurring WHERE user_id=? ORDER BY date DESC,id DESC', (g.user['id'],))])
        data = request.get_json(silent=True) or {}
        values = validate(data)
        try:
            end = date.fromisoformat(str(data.get('end_date', '')))
            start = date.fromisoformat(values[1])
        except ValueError:
            raise ValueError('Enter a valid end date.')
        frequency = str(data.get('repeat', ''))
        if end < start or frequency not in {'Day', 'Week', 'Month', 'Quarter', '6 months', 'Year'}:
            raise ValueError('Invalid repeat interval or end date.')
        db().execute('INSERT INTO recurring (user_id,type,date,category,amount,currency,account,note,description,end_date,repeat) VALUES (?,?,?,?,?,?,?,?,?,?,?)', (g.user['id'], *values, end.isoformat(), frequency))
        materialize()
        return jsonify(ok=True), 201

    @app.get('/api/stats')
    @auth
    def stats():
        materialize()
        today = date.today()
        rows = db().execute('SELECT * FROM transactions WHERE user_id=? AND currency=? AND date<=?', (g.user['id'], g.user['currency'], today.isoformat())).fetchall()
        def totals(items):
            inc = sum((Decimal(r['amount']) for r in items if r['type'] == 'Income'), Decimal(0))
            out = sum((Decimal(r['amount']) for r in items if r['type'] == 'Expense'), Decimal(0))
            return {'income': float(inc), 'expenses': float(out), 'balance': float(inc - out)}
        ytd = [r for r in rows if r['date'].startswith(str(today.year))]
        month = [r for r in ytd if r['date'].startswith(today.strftime('%Y-%m'))]
        year_totals = totals(ytd)
        overall = totals(rows)
        years = max(1, today.year - min((int(r['date'][:4]) for r in rows), default=today.year) + 1)
        periods = {'month': totals(month), 'ytd': year_totals,
                   'monthly_average': {k: v / today.month for k, v in year_totals.items()},
                   'yearly_average': {k: v / years for k, v in overall.items()}}
        accounts = [{'account': a, **totals([r for r in ytd if r['account'] == a])} for a in sorted(ACCOUNTS)]
        categories = []
        for kind in ('Income', 'Expense'):
            for category in sorted({r['category'] for r in ytd if r['type'] == kind}):
                categories.append({'type': kind, 'category': category, 'total': float(sum((Decimal(r['amount']) for r in ytd if r['type'] == kind and r['category'] == category), Decimal(0)))})
        monthly = [{'month': f'{today.year}-{m:02}', **totals([r for r in ytd if r['date'].startswith(f'{today.year}-{m:02}')])} for m in range(1, 13)]
        return jsonify(**year_totals, accounts=accounts, categories=categories, monthly=monthly, periods=periods, currency=g.user['currency'])

    @app.get('/api/export')
    @auth
    def export():
        materialize()
        output = io.StringIO(newline='')
        writer = csv.writer(output)
        writer.writerow(FIELDS)
        for row in db().execute('SELECT ' + ','.join(FIELDS) + ' FROM transactions WHERE user_id=? ORDER BY date DESC,id DESC', (g.user['id'],)):
            writer.writerow(tuple(row))
        return Response(output.getvalue(), mimetype='text/csv', headers={'Content-Disposition': 'attachment; filename=finance-backup.csv'})

    @app.post('/api/import')
    @auth
    def import_csv():
        upload = request.files.get('file')
        if not upload:
            raise ValueError('Choose a CSV file.')
        try:
            text = upload.read().decode('utf-8-sig')
            reader = csv.DictReader(io.StringIO(text))
            if not reader.fieldnames or not set(FIELDS).issubset(reader.fieldnames):
                raise ValueError('CSV columns do not match the backup format.')
            rows = [validate(row) for row in reader]
        except (UnicodeDecodeError, csv.Error):
            raise ValueError('Invalid UTF-8 CSV file.')
        materialize()
        count = 0
        for values in rows:
            where = ' AND '.join(field + '=?' for field in FIELDS)
            if not db().execute('SELECT 1 FROM transactions WHERE user_id=? AND ' + where, (g.user['id'], *values)).fetchone():
                insert_transaction(values)
                count += 1
        db().commit()
        return jsonify(imported=count)

    def send_mail(recipient, subject, filename, content, maintype, subtype):
        host = os.environ.get('SMTP_HOST')
        sender = os.environ.get('SMTP_FROM')
        if not host or not sender:
            return jsonify(error='Email is not configured on this server.'), 503
        if not recipient or '\n' in recipient or '\r' in recipient or '@' not in recipient:
            raise ValueError('Enter a valid email address.')
        message = EmailMessage()
        message['Subject'], message['From'], message['To'] = subject, sender, recipient
        message.set_content('Your requested finance report is attached.')
        message.add_attachment(content, maintype=maintype, subtype=subtype, filename=filename)
        try:
            with smtplib.SMTP(host, int(os.environ.get('SMTP_PORT', '587')), timeout=15) as smtp:
                if os.environ.get('SMTP_STARTTLS', '1') == '1':
                    smtp.starttls()
                if os.environ.get('SMTP_USER'):
                    smtp.login(os.environ['SMTP_USER'], os.environ.get('SMTP_PASSWORD', ''))
                smtp.send_message(message)
        except (OSError, smtplib.SMTPException):
            return jsonify(error='Unable to send email; check server configuration.'), 502
        return jsonify(ok=True)

    @app.post('/api/email-export')
    @auth
    def email_export():
        data = request.get_json(silent=True) or {}
        return send_mail(str(data.get('email', '')), 'Finance backup', 'finance-backup.csv', export().get_data(), 'text', 'csv')

    @app.post('/api/email-summary')
    @auth
    def email_summary():
        data = request.get_json(silent=True) or {}
        image = str(data.get('image', ''))
        try:
            if not image.startswith('data:image/png;base64,'):
                raise ValueError()
            content = base64.b64decode(image.split(',', 1)[1], validate=True)
            if not content.startswith(b'\x89PNG\r\n\x1a\n'):
                raise ValueError()
        except (ValueError, TypeError):
            raise ValueError('Invalid PNG image.')
        return send_mail(str(data.get('email', '')), 'Finance summary', 'finance-summary.png', content, 'image', 'png')

    return app


if __name__ == '__main__':
    app = create_app()
    app.run(host=os.environ.get('HOST', '127.0.0.1'), port=int(os.environ.get('PORT', '5000')))