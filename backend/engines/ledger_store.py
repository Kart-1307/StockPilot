from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

DATA_DIR = Path(__file__).resolve().parent.parent.parent / "data"
DB_PATH = DATA_DIR / "stockpilot_ledger.sqlite"


def _get_conn() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS recommendation_ledger (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          symbol TEXT NOT NULL,
          short_symbol TEXT NOT NULL,
          company_name TEXT NOT NULL,
          exchange TEXT NOT NULL,
          sector TEXT NOT NULL,
          horizon TEXT NOT NULL,
          signal TEXT NOT NULL,
          composite_score INTEGER NOT NULL,
          confidence_pct INTEGER NOT NULL,
          price_at_signal REAL,
          as_of_date TEXT,
          created_at TEXT NOT NULL,
          statistical_score INTEGER,
          fundamental_score INTEGER,
          macro_score INTEGER,
          sentiment_score INTEGER,
          ml_prob_positive REAL,
          ml_oos_accuracy_pct REAL,
          ml_brier_score REAL,
          ml_passed_gate INTEGER NOT NULL DEFAULT 0,
          conflict_detected INTEGER NOT NULL DEFAULT 0,
          top_evidence TEXT NOT NULL,
          top_risk TEXT NOT NULL,
          source_run TEXT NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def query_ledger_rows(
    symbol: Optional[str] = None,
    horizon: str = "all",
    signal: str = "ALL",
    limit: int = 100,
) -> Dict[str, Any]:
    conn = _get_conn()
    try:
        clauses: List[str] = []
        params: List[Any] = []
        if symbol:
            clean = symbol.strip().upper()
            clauses.append("(UPPER(symbol) = ? OR UPPER(short_symbol) = ?)")
            params.extend([clean, clean.replace(".NS", "").replace(".BO", "")])
        if horizon in ("long_term", "swing"):
            clauses.append("horizon = ?")
            params.append(horizon)
        if signal and signal.upper() != "ALL":
            clauses.append("signal = ?")
            params.append(signal.upper())

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        safe_limit = max(1, min(200, int(limit)))

        total_row = conn.execute(
            f"SELECT COUNT(*) AS cnt FROM recommendation_ledger {where_sql}",
            params,
        ).fetchone()
        rows = conn.execute(
            f"SELECT * FROM recommendation_ledger {where_sql} ORDER BY id DESC LIMIT ?",
            [*params, safe_limit],
        ).fetchall()

        records = [dict(r) for r in rows]
        return {
            "totalCount": int(total_row["cnt"]) if total_row else len(records),
            "storageEngine": (
                "SQLite Local Audit Ledger (DATABASE_URL configured)"
                if os.getenv("DATABASE_URL")
                else f"SQLite Persistent Audit Ledger ({DB_PATH.name})"
            ),
            "records": records,
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
        }
    finally:
        conn.close()
