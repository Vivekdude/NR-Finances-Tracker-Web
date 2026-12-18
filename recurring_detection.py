"""Detect bounded recurring schedules among newly imported transactions."""
import calendar
from collections import defaultdict
from datetime import date, timedelta


def _occurrence(start, frequency, number):
    if frequency in ('Day', 'Week'):
        return start + timedelta(days=number * (1 if frequency == 'Day' else 7))
    index = start.year * 12 + start.month - 1 + number * (1 if frequency == 'Month' else 12)
    year, month = divmod(index, 12)
    return date(year, month + 1, min(start.day, calendar.monthrange(year, month + 1)[1]))


def detect_recurring(connection, user_id, inserted_ids):
    """Create bounded rules for consecutive imported occurrences; return the rule count.

    Changes remain in the caller's transaction. If necessary, one is started
    and left open for the caller to commit or roll back.
    """
    ids = list(dict.fromkeys(inserted_ids))
    if not ids:
        return 0

    if not connection.in_transaction:
        connection.execute('BEGIN')
    connection.execute('SAVEPOINT recurring_detection')
    try:
        groups = defaultdict(lambda: defaultdict(list))
        for offset in range(0, len(ids), 500):
            batch = ids[offset:offset + 500]
            placeholders = ','.join('?' for _ in batch)
            rows = connection.execute(
                'SELECT id,date,type,category,amount,currency,account,note,description '
                'FROM transactions WHERE user_id=? AND recurring_id IS NULL AND id IN (' + placeholders + ')',
                (user_id, *batch),
            )
            for row in rows:
                transaction_id, raw_date, *signature = row
                try:
                    day = date.fromisoformat(raw_date)
                    if day.isoformat() != raw_date:
                        continue
                except (TypeError, ValueError):
                    continue
                groups[tuple(signature)][day].append(transaction_id)

        count = 0
        for signature, dates in groups.items():
            # Multiple identical transactions on one date cannot share a rule.
            available = {day: values[0] for day, values in dates.items() if len(values) == 1}
            candidates = []
            for start in sorted(available):
                for frequency in ('Day', 'Week', 'Month', 'Year'):
                    days = [start]
                    while True:
                        try:
                            next_day = _occurrence(start, frequency, len(days))
                        except (OverflowError, ValueError):
                            break
                        if next_day not in available:
                            break
                        days.append(next_day)
                    if len(days) >= 3:
                        candidates.append((days, frequency))

            candidates.sort(key=lambda candidate: (-len(candidate[0]), candidate[0][0],
                                                    ('Day', 'Week', 'Month', 'Year').index(candidate[1])))
            used = set()
            for days, frequency in candidates:
                if any(day in used for day in days):
                    continue
                start, end = days[0].isoformat(), days[-1].isoformat()
                existing = connection.execute(
                    "SELECT 1 FROM recurring WHERE user_id=? AND type=? AND category=? AND amount=? "
                    "AND currency=? AND account=? AND note=? AND description=? AND date<=? "
                    "AND (end_date IS NULL OR end_date='' OR end_date>=?) LIMIT 1",
                    (user_id, *signature, end, start),
                ).fetchone()
                if existing:
                    continue
                cursor = connection.execute(
                    'INSERT INTO recurring (user_id,type,date,end_date,repeat,category,amount,currency,account,note,description) '
                    'VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                    (user_id, signature[0], start, end, frequency, *signature[1:]),
                )
                for day in days:
                    connection.execute(
                        'UPDATE transactions SET recurring_id=? WHERE id=? AND user_id=? AND recurring_id IS NULL',
                        (cursor.lastrowid, available[day], user_id),
                    )
                used.update(days)
                count += 1
        connection.execute('RELEASE SAVEPOINT recurring_detection')
        return count
    except Exception:
        connection.execute('ROLLBACK TO SAVEPOINT recurring_detection')
        connection.execute('RELEASE SAVEPOINT recurring_detection')
        raise