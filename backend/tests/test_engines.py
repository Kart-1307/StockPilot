import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from engines.ledger_store import query_ledger_rows  # noqa: E402


class TestPythonBackendParity(unittest.TestCase):
    def test_sqlite_ledger_query_runs_cleanly(self):
        result = query_ledger_rows(limit=10)
        self.assertIn("totalCount", result)
        self.assertIn("records", result)
        self.assertIsInstance(result["records"], list)

    def test_sqlite_ledger_parameterized_filter_handles_injection_payload(self):
        result = query_ledger_rows(symbol="RELIANCE' OR '1'='1", limit=10)
        self.assertEqual(result["totalCount"], 0)
        self.assertEqual(result["records"], [])

    def test_backtest_engine_syntax_and_exports(self):
        backtest_file = BACKEND_DIR / "engines" / "backtest_engine.py"
        source = backtest_file.read_text(encoding="utf-8")
        compile(source, str(backtest_file), "exec")
        self.assertIn("def run_causal_backtest_df", source)

    def test_performance_router_imports_valid_provider(self):
        perf_file = BACKEND_DIR / "routers" / "performance.py"
        source = perf_file.read_text(encoding="utf-8")
        self.assertIn("YFinanceMarketProvider", source)
        self.assertNotIn("YFinanceProvider()", source)

    def test_ml_engine_syntax_and_metrics(self):
        ml_file = BACKEND_DIR / "engines" / "ml_engine.py"
        source = ml_file.read_text(encoding="utf-8")
        compile(source, str(ml_file), "exec")
        self.assertIn("brierSkillScore", source)
        self.assertIn("roc_auc_score", source)
        self.assertIn("confusion_matrix", source)

    def test_fastapi_app_health_when_installed(self):
        try:
            from fastapi.testclient import TestClient  # type: ignore
            from main import app  # type: ignore
        except ImportError:
            self.skipTest("FastAPI test dependencies are not installed in this Python environment.")

        client = TestClient(app)
        res = client.get("/api/v1/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body.get("status"), "ok")
        self.assertEqual(body.get("backendMode"), "fastapi")


if __name__ == "__main__":
    unittest.main()
