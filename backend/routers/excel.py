"""
FastAPI parity router for the 39-Parameter Excel Stock Analyzer.
Supports CSV and XLSX (via openpyxl when installed) without external market overrides.
"""
from __future__ import annotations

import base64
import csv
import io
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/v1/excel", tags=["Excel Analyzer"])

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_ROWS = 2000

SUPPORTED_39_PARAMS: List[str] = [
    "TTQ", "OPEN", "TTV", "PRECLS", "HIGH", "LOW", "WTAVG", "T+1",
    "GROSSPROFIT", "SALES", "NIFTYWEIGHTAGE", "DEPRECIATION", "CURRRATIO",
    "QPAT", "BETA12", "BETA6", "TAXCHARGES", "BETA3",
    "52WKLOW", "52WKHIGH", "INTRADAYRANK",
    "INDIAN%AGE", "OTHER%AGE", "FII%AGE", "FOREIGN%AGE", "DII%AGE",
    "FACEVALUE", "BV", "PROPOSEDDIV.", "S1-R1", "MKTCAP", "LTQ",
    "S3-R3", "TBQ", "S2-R2", "DIV.YIELD", "EPS", "TSQ", "PE",
]


class ExcelAnalyzeBody(BaseModel):
    fileName: str = Field(..., min_length=1, max_length=160)
    fileBase64: str = Field(..., min_length=4)
    sheetName: Optional[str] = None
    preset: str = "long_term"


def _normalize_header(text: str) -> str:
    return re.sub(r"[\s_\-()[\]:/\\]", "", text.strip().upper())


def _parse_number(raw: Any) -> Optional[float]:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    s = str(raw).strip().replace("₹", "").replace(",", "").replace("%", "")
    if not s or s.upper() in {"-", "--", "NA", "N/A", "NIL"}:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _read_rows(file_name: str, data: bytes, sheet_name: Optional[str]) -> Tuple[List[str], str, List[List[Any]]]:
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(status_code=400, detail="Uploaded file exceeds the 10 MB limit.")

    if file_name.lower().endswith(".xlsx") or data[:2] == b"PK":
        try:
            import openpyxl  # type: ignore
        except ImportError as exc:
            raise HTTPException(
                status_code=501,
                detail="openpyxl is not installed in Python environment; use integrated Node gateway or upload CSV.",
            ) from exc
        wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True, read_only=True)
        names = list(wb.sheetnames)
        if not names:
            raise HTTPException(status_code=400, detail="Workbook has no sheets.")
        active = sheet_name if sheet_name in names else names[0]
        ws = wb[active]
        rows: List[List[Any]] = []
        for idx, row in enumerate(ws.iter_rows(values_only=True)):
            if idx >= MAX_ROWS + 20:
                break
            vals = list(row)
            if any(v is not None and str(v).strip() != "" for v in vals):
                rows.append(vals)
        return names, active, rows

    text = data.decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(text))
    rows = [r for r in reader if any(c.strip() for c in r)][: MAX_ROWS + 20]
    return ["Sheet1"], "Sheet1", rows


@router.post("/analyze")
def analyze_excel(body: ExcelAnalyzeBody) -> Dict[str, Any]:
    raw_b64 = body.fileBase64.split(",", 1)[-1]
    try:
        raw_bytes = base64.b64decode(raw_b64)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 payload.") from exc

    sheet_names, active_sheet, rows = _read_rows(body.fileName, raw_bytes, body.sheetName)
    if len(rows) < 2:
        raise HTTPException(status_code=400, detail="Spreadsheet requires a header row and at least one stock row.")

    headers = [str(h or "").strip() for h in rows[0]]
    canonical_lookup = {_normalize_header(p): p for p in SUPPORTED_39_PARAMS}
    matched_indices: Dict[str, int] = {}
    symbol_idx: Optional[int] = None
    for i, h in enumerate(headers):
        norm = _normalize_header(h)
        if norm in {"SYMBOL", "SCRIP", "TICKER", "STOCK", "SCRIPNAME"} and symbol_idx is None:
            symbol_idx = i
        elif norm in canonical_lookup:
            matched_indices[canonical_lookup[norm]] = i

    if not matched_indices:
        raise HTTPException(status_code=400, detail="No supported 39-parameter headers detected.")

    analyzed = []
    for row_num, row in enumerate(rows[1:MAX_ROWS + 1], start=2):
        symbol = (
            str(row[symbol_idx]).strip().upper()
            if symbol_idx is not None and symbol_idx < len(row) and row[symbol_idx]
            else f"ROW_{row_num}"
        )
        pe = _parse_number(row[matched_indices["PE"]]) if "PE" in matched_indices and matched_indices["PE"] < len(row) else None
        eps = _parse_number(row[matched_indices["EPS"]]) if "EPS" in matched_indices and matched_indices["EPS"] < len(row) else None
        tbq = _parse_number(row[matched_indices["TBQ"]]) if "TBQ" in matched_indices and matched_indices["TBQ"] < len(row) else None
        tsq = _parse_number(row[matched_indices["TSQ"]]) if "TSQ" in matched_indices and matched_indices["TSQ"] < len(row) else None

        scores: List[float] = []
        if pe is not None:
            scores.append(80.0 if 0 < pe <= 22 else 60.0 if 22 < pe <= 38 else 32.0)
        if eps is not None:
            scores.append(78.0 if eps >= 20 else 58.0 if eps > 0 else 20.0)
        if tbq is not None and tsq is not None and (tbq + tsq) > 0:
            buy_ratio = (tbq / (tbq + tsq)) * 100.0
            scores.append(82.0 if buy_ratio >= 60 else 54.0 if buy_ratio >= 45 else 30.0)

        composite = round(sum(scores) / len(scores), 1) if scores else None
        signal = (
            "NO SIGNAL"
            if composite is None or len(scores) < 2
            else "STRONG BUY" if composite >= 74
            else "BUY" if composite >= 61
            else "HOLD" if composite >= 46
            else "SELL"
        )
        analyzed.append(
            {
                "rowNumber": row_num,
                "symbol": symbol,
                "compositeScore": composite,
                "signal": signal,
                "mappedFieldsCount": len(matched_indices),
                "coveragePct": round((len(matched_indices) / len(SUPPORTED_39_PARAMS)) * 100.0, 1),
            }
        )

    analyzed.sort(key=lambda x: x["compositeScore"] if x["compositeScore"] is not None else -1, reverse=True)
    return {
        "fileName": body.fileName,
        "sheetNames": sheet_names,
        "activeSheet": active_sheet,
        "preset": body.preset,
        "analyzedAt": datetime.now(timezone.utc).isoformat(),
        "matchedParameters": list(matched_indices.keys()),
        "stocks": analyzed,
    }
