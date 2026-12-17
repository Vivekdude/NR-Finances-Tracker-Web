import csv
import io
import os
import tempfile
import unittest
from datetime import date

from app import create_app


class AppIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.app = create_app({
            "TESTING": True,
            "DATABASE": os.path.join(self.tempdir.name, "test.db"),
            "SECRET_KEY": "integration-test-secret",
        })
        self.client = self.app.test_client()
        self.addCleanup(self.tempdir.cleanup)

    def register(self, client, userid):
        return client.post("/api/auth/register", json={
            "name": userid,
            "userid": userid,
            "password": "password123",
            "email": f"{userid}@example.com",
            "address": "123 Test Street",
            "country": "US",
            "currency": "USD",
        })

    def login(self, client, userid, password="password123"):
        return client.post("/api/auth/login", json={
            "userid": userid,
            "password": password,
        })

    def authenticated_client(self, userid):
        client = self.app.test_client()
        self.assertIn(self.register(client, userid).status_code, (200, 201))
        self.assertEqual(self.login(client, userid).status_code, 200)
        return client

    def transaction(self, **overrides):
        transaction = {
            "type": "expense",
            "date": "2024-01-15",
            "category": "Food",
            "amount": 25.50,
            "currency": "USD",
            "account": "Bank Accounts",
            "note": "Lunch",
            "description": "Integration test",
        }
        transaction.update(overrides)
        return transaction

    def items(self, response, key):
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        if isinstance(data, dict):
            data = data[key]
        self.assertIsInstance(data, list)
        return data

    def test_authentication_and_logout(self):
        self.assertEqual(self.client.get("/api/me").status_code, 401)
        self.assertEqual(self.client.get("/api/transactions").status_code, 401)
        self.assertIn(self.register(self.client, "alice").status_code, (200, 201))
        self.assertIn(self.register(self.client, "alice").status_code, (400, 409))
        self.assertEqual(self.login(self.client, "alice", "wrong-password").status_code, 401)
        self.assertEqual(self.login(self.client, "alice").status_code, 200)
        self.assertEqual(self.client.get("/api/me").status_code, 200)
        self.assertEqual(self.client.post("/api/auth/logout").status_code, 200)
        self.assertEqual(self.client.get("/api/me").status_code, 401)
        self.assertEqual(self.client.get("/api/transactions").status_code, 401)

    def test_profile_and_transactions_are_isolated_by_user(self):
        alice = self.authenticated_client("alice")
        bob = self.authenticated_client("bob")
        self.assertEqual(alice.put("/api/me", json={"currency": "EUR"}).status_code, 200)
        self.assertEqual(alice.get("/api/me").get_json()["currency"], "EUR")
        self.assertEqual(bob.get("/api/me").get_json()["currency"], "USD")
        self.assertIn(alice.post("/api/transactions", json=self.transaction(note="alice-only")).status_code, (200, 201))
        self.assertIn(bob.post("/api/transactions", json=self.transaction(note="bob-only")).status_code, (200, 201))
        alice_items = self.items(alice.get("/api/transactions"), "transactions")
        bob_items = self.items(bob.get("/api/transactions"), "transactions")
        self.assertEqual(len(alice_items), 1)
        self.assertEqual(len(bob_items), 1)
        self.assertEqual(alice_items[0]["note"], "alice-only")
        self.assertEqual(bob_items[0]["note"], "bob-only")
        self.assertNotIn(b"bob-only", alice.get("/api/export").data)
        self.assertNotIn(b"alice-only", bob.get("/api/export").data)

    def test_transaction_validation_rejects_bad_inputs(self):
        client = self.authenticated_client("alice")
        for invalid in (
            self.transaction(amount=-1),
            self.transaction(amount="not-a-number"),
            self.transaction(date="not-a-date"),
            self.transaction(type="invalid"),
            {},
        ):
            with self.subTest(transaction=invalid):
                self.assertEqual(client.post("/api/transactions", json=invalid).status_code, 400)
        self.assertEqual(self.items(client.get("/api/transactions"), "transactions"), [])

    def test_transaction_pagination(self):
        client = self.authenticated_client("alice")
        for number in range(5):
            response = client.post("/api/transactions", json=self.transaction(note=f"item-{number}"))
            self.assertIn(response.status_code, (200, 201))
        first = self.items(client.get("/api/transactions?limit=2&offset=0"), "transactions")
        second = self.items(client.get("/api/transactions?limit=2&offset=2"), "transactions")
        last = self.items(client.get("/api/transactions?limit=2&offset=4"), "transactions")
        self.assertEqual([len(first), len(second), len(last)], [2, 2, 1])
        self.assertEqual(len({item["note"] for item in first + second + last}), 5)
        self.assertEqual(self.items(client.get("/api/transactions?limit=2&offset=5"), "transactions"), [])

    def test_csv_export_import_deduplicates(self):
        alice = self.authenticated_client("alice")
        bob = self.authenticated_client("bob")
        for note in ("csv-first", "csv-second"):
            self.assertIn(alice.post("/api/transactions", json=self.transaction(note=note)).status_code, (200, 201))
        exported = alice.get("/api/export")
        self.assertEqual(exported.status_code, 200)
        self.assertIn("text/csv", exported.content_type)
        rows = list(csv.DictReader(io.StringIO(exported.data.decode("utf-8-sig"))))
        self.assertEqual({row["note"] for row in rows}, {"csv-first", "csv-second"})
        for _ in range(2):
            response = bob.post("/api/import", data={
                "file": (io.BytesIO(exported.data), "transactions.csv"),
            }, content_type="multipart/form-data")
            self.assertIn(response.status_code, (200, 201))
        imported = self.items(bob.get("/api/transactions"), "transactions")
        self.assertEqual(len(imported), 2)
        self.assertEqual({item["note"] for item in imported}, {"csv-first", "csv-second"})
        self.assertEqual(len(self.items(alice.get("/api/transactions"), "transactions")), 2)

    def test_recurring_retroactive_generation_and_stats(self):
        client = self.authenticated_client("alice")
        other = self.authenticated_client("bob")
        today = date.today()
        start = date(today.year - 1, today.month, 1)
        end = date(today.year, today.month, 1)
        recurring = self.transaction(
            date=start.isoformat(), end_date=end.isoformat(), repeat="Month",
            amount=7.25, note="monthly-recurring",
        )
        self.assertIn(client.post("/api/recurring", json=recurring).status_code, (200, 201))
        self.assertEqual(len(self.items(client.get("/api/recurring"), "recurring")), 1)
        self.assertEqual(self.items(other.get("/api/recurring"), "recurring"), [])
        transactions = self.items(client.get("/api/transactions?limit=100&offset=0"), "transactions")
        generated = [item for item in transactions if item["note"] == "monthly-recurring"]
        self.assertEqual(len(generated), 13)
        self.assertEqual(len({item["date"] for item in generated}), 13)
        self.assertEqual(self.items(other.get("/api/transactions"), "transactions"), [])
        stats = client.get("/api/stats")
        self.assertEqual(stats.status_code, 200)
        self.assertEqual(stats.get_json()["expenses"], today.month * 7.25)
        self.assertEqual(len(self.items(client.get("/api/transactions?limit=100&offset=0"), "transactions")), 13)


if __name__ == "__main__":
    unittest.main()