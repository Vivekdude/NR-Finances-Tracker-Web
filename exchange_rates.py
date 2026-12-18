"""Historical exchange rates, cached by transaction date and source currency."""
import json
from decimal import Decimal, InvalidOperation
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen


class ExchangeRateError(Exception):
    """Historical rates could not be obtained reliably."""


def historical_rate(connection, day, source, target):
    if source == target:
        return Decimal(1)
    connection.execute('CREATE TABLE IF NOT EXISTS exchange_rates (day TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL, rate TEXT NOT NULL, rate_date TEXT NOT NULL, PRIMARY KEY(day, source, target))')
    cached = connection.execute('SELECT rate FROM exchange_rates WHERE day=? AND source=? AND target=?', (day, source, target)).fetchone()
    if cached:
        return Decimal(cached[0])
    url = 'https://api.frankfurter.dev/v2/rates?' + urlencode({'date': day, 'base': source, 'quotes': target})
    try:
        with urlopen(url, timeout=8) as response:
            payload = json.load(response, parse_float=Decimal)
        entry = next(item for item in payload if item['base'].upper() == source and item['quote'].upper() == target)
        rate = Decimal(str(entry['rate']))
        rate_date = entry['date']
        if not rate.is_finite() or rate <= 0 or rate_date > day:
            raise ValueError('Invalid historical rate')
    except (HTTPError, URLError, TimeoutError, OSError, ValueError, KeyError, TypeError, InvalidOperation, StopIteration) as exc:
        raise ExchangeRateError(f'Historical exchange rate unavailable for {source}/{target} on {day}.') from exc
    connection.execute('INSERT OR REPLACE INTO exchange_rates VALUES (?,?,?,?,?)', (day, source, target, str(rate), rate_date))
    return rate