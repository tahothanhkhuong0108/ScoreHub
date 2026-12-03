"""Read handwritten and blurry score cells with a fast, unclipped 100% local open-source ONNX AI ensemble.

Models combined locally on CPU (no cloud API required):
- RapidOCR PP-OCRv6 Small   (PP-OCRv6_rec_small.onnx   - ~2.5s/page batched, strong Vietnamese/handwriting)
- PaddleOCR en_PP-OCRv5     (en_PP-OCRv5_rec_mobile.onnx - ~2.2s/page batched, ASCII-only digits/decimals)
- RapidOCR PP-OCRv6 Medium  (PP-OCRv6_rec_medium.onnx  - heavy verifier ONLY on uncertain/disputed cells!)
- MNIST-12 digit classifier (mnist-12.onnx             - fast isolated digit segmenter)

Also handles:
- Strict blank-cell rejection (0 false positives on empty ĐĐGck / ĐTB mhk columns)
- Multi-score single-cell splitting + string-level splitting -> takes HIGHER score (max)
- Vietnamese decimal comma recovery ('90' -> '9.0', '7,3' -> '7.3', '1,0+' -> '1.0')
- Letter grades ('Đ' / 'CĐ') for qualitative subjects like HĐTN
"""
from decimal import Decimal
import re
import unicodedata

from digit_reader import digit_grade
from score_refinement import (
    crop_polygon,
    read_numeric_cells,
    source_pixels,
    split_multi_score_crops,
)


def parse_vn_grade(text, grade):
    """Parse handwritten Vietnamese score text -> (normalized_grade, format_weight)."""
    if not text:
        return None, 0.0
    raw = unicodedata.normalize("NFKC", str(text)).strip()
    cleaned = re.sub(r"\s+", "", raw).strip("`'\"“”‘’")
    cleaned = re.sub(r"[+\-*•·]+$", "", cleaned)
    cleaned = re.sub(r"[.,]+$", "", cleaned)
    if not cleaned:
        return None, 0.0

    # Letter grades (Đ / CĐ)
    folded = re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFD", cleaned.casefold()).replace("đ", "d"))
    if folded in ("d", "dat"):
        return "Đ", 1.0
    if folded in ("cd", "chuadat"):
        return "CĐ", 1.0

    # Direct numeric grade (0..10)
    direct = grade(cleaned)
    if direct is not None:
        if direct in ("Đ", "CĐ"):
            return direct, 1.0
        exp = Decimal(direct).as_tuple().exponent
        if exp >= -2:
            return direct, 1.0
        return direct, 0.72

    # Fix common OCR letter-for-digit substitutions in handwritten digits
    trans = str.maketrans({
        "O": "0", "o": "0", "Q": "0", "D": "0",
        "I": "1", "l": "1", "|": "1",
        "S": "5", "s": "5",
        "B": "8",
        "Z": "2", "z": "2",
    })
    if any(ch.isdigit() for ch in cleaned) and len(cleaned) <= 5:
        sub = cleaned.translate(trans)
        direct_sub = grade(sub)
        if direct_sub is not None:
            return direct_sub, 0.80
        cleaned = sub

    # Missed comma between 2 digits ('90' -> '9.0', '75' -> '7.5', '63' -> '6.3', '38' -> '3.8')
    if re.fullmatch(r"[0-9][0-9]", cleaned) and cleaned != "10":
        return grade(cleaned[0] + "." + cleaned[1]), 0.90

    # Comma/dot misread as thin stroke or colon ('713' -> '7.3', '610' -> '6.0', '8:5' -> '8.5')
    if re.fullmatch(r"[0-9][1Iil|:;·,.'`][0-9]", cleaned):
        return grade(cleaned[0] + "." + cleaned[-1]), 0.78
    if re.fullmatch(r"[0-9][,.][1iIl][0-9]", cleaned):
        return grade(cleaned[0] + "." + cleaned[-1]), 0.72

    if cleaned in ("100", "10.0", "10,0"):
        return "10", 0.86

    return None, 0.0


def parse_multi_token_highest(text, grade):
    """If a single OCR string contains 2+ space-separated scores (e.g. '5,0 5,5' or '510 5.5'), return max."""
    direct, fw = parse_vn_grade(text, grade)
    if direct is not None:
        return direct, fw
    if not text:
        return None, 0.0
    parts = re.split(r"[\s/;|]+", str(text).strip())
    if len(parts) < 2:
        return None, 0.0
    found = []
    for p in parts:
        val, w = parse_vn_grade(p, grade)
        if val is not None and val not in ("Đ", "CĐ"):
            try:
                found.append((Decimal(val), val, w))
            except Exception:
                pass
    if found:
        found.sort(key=lambda x: (-x[0], -x[2]))
        return found[0][1], found[0][2] * 0.92
    return None, 0.0


def one_decimal(text, grade):
    return parse_vn_grade(text, grade)


def _ensemble_vote(readings, grade):
    """Combine independent local AI readings via weighted consensus voting."""
    votes = {}
    supporters = {}
    for model_name, raw, conf, model_weight in readings:
        if not raw or conf < 0.20:
            continue
        val, fmt_w = parse_multi_token_highest(raw, grade)
        if val is None:
            continue
        score = float(model_weight) * float(fmt_w) * min(1.0, max(0.35, float(conf)))
        votes[val] = votes.get(val, 0.0) + score
        supporters.setdefault(val, set()).add(model_name)

    if not votes:
        return None, 0.0

    ranked = sorted(votes.items(), key=lambda item: -item[1])
    best_val, best_score = ranked[0]
    second_score = ranked[1][1] if len(ranked) > 1 else 0.0
    n_agree = len(supporters.get(best_val, set()))
    strong_agree = len(supporters.get(best_val, set()) & {"small", "small_ctc", "medium", "medium_ctc", "en", "prior"})

    if strong_agree >= 2 and (second_score == 0.0 or best_score >= second_score * 1.25):
        confidence = min(0.98, 0.92 + 0.02 * strong_agree)
    elif n_agree >= 2 and (second_score == 0.0 or best_score >= second_score * 1.20):
        confidence = min(0.93, 0.88 + 0.02 * n_agree)
    elif best_score >= 1.05 and second_score == 0.0:
        confidence = 0.90
    else:
        margin = best_score / max(0.01, best_score + second_score)
        confidence = min(0.86, max(0.55, margin * 0.90))

    return best_val, confidence


def read_handwritten_scores(
    scan,
    filename,
    grade,
    medium,
    digits,
    *,
    single_decimal=False,
    small=None,
    server=None,
    en_engine=None,
    trocr=None,
):
    image = source_pixels(filename)
    rows = [[dict(cell) for cell in row] for row in scan["rows"]]

    # Collect all non-blank score sub-crops across the page for fast batched ONNX inference.
    cell_entries = []  # (cell_dict, sub_crop_indices, prior_raw, prior_conf)
    all_crops = []
    all_digit_preds = []

    for row in rows:
        for cell, column in zip(row, scan["columns"]):
            if not column["role"].startswith("score:") or not cell.get("polygon"):
                continue
            # Trust text_table_ocr's flat-image blank verdict if cell has no raw text AND was already confirmed blank
            # UNLESS split_multi_score_crops sees strong genuine interior ink (e.g. row 1 clipped box).
            crop = crop_polygon(image, cell["polygon"])
            sub_crops = split_multi_score_crops(crop, enhance=True)
            if not sub_crops:
                cell.update(raw="", confidence=0.0, blank=True)
                continue
            # If text_table_ocr already proved this cell blank on the rectified table AND column is endterm/average/tx3/tx4
            # with zero raw text, require slightly stronger ink confirmation (avoids curved border bleed on empty cols).
            if cell.get("blank") and not cell.get("raw") and column["role"] in (
                "score:regular:3", "score:regular:4", "score:endterm", "score:average",
            ):
                from score_refinement import _clean_cell_ink
                chk = _clean_cell_ink(crop, inset_frac_x=0.18, inset_frac_y=0.20)
                if chk is None or sum(b[4] for b in chk[2]) < 75:
                    cell.update(raw="", confidence=0.0, blank=True)
                    continue
            start_idx = len(all_crops)
            for sc in sub_crops:
                all_crops.append(sc)
                all_digit_preds.append(digit_grade(sc, digits))
            end_idx = len(all_crops)
            cell_entries.append((cell, list(range(start_idx, end_idx)), cell.get("raw", ""), float(cell.get("confidence", 0.0))))

    if not all_crops:
        return {**scan, "rows": rows}

    # Stage 1 (Fast ~2.5s): Batched PP-OCRv6 Small on ALL non-blank score sub-crops
    small_preds = (
        read_numeric_cells(small, all_crops, needs_constraint=lambda raw: parse_multi_token_highest(raw, grade)[0] is None)
        if small is not None
        else [("", 0.0, "", 0.0)] * len(all_crops)
    )

    # Stage 2 (Fast ~2.2s): Batched en_PP-OCRv5 mobile (ASCII digits/decimals only — zero Vietnamese/Chinese noise!)
    en_preds = (
        read_numeric_cells(en_engine, all_crops, needs_constraint=lambda raw: parse_multi_token_highest(raw, grade)[0] is None)
        if en_engine is not None
        else [("", 0.0, "", 0.0)] * len(all_crops)
    )

    # Stage 3 (Selective ~6-12s): Batched PP-OCRv6 Medium ONLY on disputed/uncertain crops!
    crop_meta = {}
    for _, indices, prior_raw, prior_conf in cell_entries:
        is_multi = len(indices) >= 2
        for idx in indices:
            crop_meta[idx] = (is_multi, prior_raw, prior_conf)

    need_medium = []
    for i in range(len(all_crops)):
        sm_raw, sm_conf, sm_con, sm_ev = small_preds[i]
        en_raw, en_conf, en_con, en_ev = en_preds[i]
        is_multi, prior_raw, _ = crop_meta[i]
        sm_val, _ = parse_multi_token_highest(sm_raw, grade)
        en_val, _ = parse_multi_token_highest(en_raw, grade)
        pr_val, _ = parse_multi_token_highest(prior_raw, grade)
        agreed = (
            (sm_val is not None and en_val == sm_val and sm_conf >= 0.72)
            or (sm_val is not None and pr_val == sm_val and sm_conf >= 0.78 and not is_multi)
            or (sm_val is not None and sm_conf >= 0.90)
        )
        if not agreed:
            need_medium.append(i)

    # Cap heavy verifier batch to keep total page latency fast (< 35s) even on noisy pages
    need_medium = need_medium[:42]
    med_preds = [("", 0.0, "", 0.0)] * len(all_crops)
    if need_medium and medium is not None:
        m_out = read_numeric_cells(
            medium,
            [all_crops[i] for i in need_medium],
            needs_constraint=lambda raw: parse_multi_token_highest(raw, grade)[0] is None,
        )
        for idx, pred in zip(need_medium, m_out):
            med_preds[idx] = pred

    # Assemble per-sub-crop consensus and apply MAX rule when 1 cell contains 2+ scores!
    for cell, indices, prior_raw, prior_conf in cell_entries:
        sub_results = []
        is_multi = len(indices) >= 2
        for i in indices:
            sm_raw, sm_conf, sm_con, sm_ev = small_preds[i]
            en_raw, en_conf, en_con, en_ev = en_preds[i]
            m_raw, m_conf, m_con, m_ev = med_preds[i]
            d_raw, d_conf = all_digit_preds[i]

            readings = [
                ("small", sm_raw, sm_conf, 1.35),
                ("medium", m_raw, m_conf, 1.40),
                ("en", en_raw, en_conf, 1.15),
                ("digit", d_raw, d_conf, 0.70),
            ]
            # Use CTC-constrained numeric path whenever raw text had non-digit strokes (e.g. 'a3' -> '9.3', '5.B' -> '5.3')
            if sm_con and sm_ev >= 0.42 and parse_multi_token_highest(sm_raw, grade)[0] is None:
                readings.append(("small_ctc", sm_con, max(0.60, min(0.90, sm_ev + 0.12)), 1.05))
            if m_con and m_ev >= 0.42 and parse_multi_token_highest(m_raw, grade)[0] is None:
                readings.append(("medium_ctc", m_con, max(0.60, min(0.90, m_ev + 0.12)), 1.10))
            if en_con and en_ev >= 0.45 and parse_multi_token_highest(en_raw, grade)[0] is None:
                readings.append(("en_ctc", en_con, max(0.55, min(0.86, en_ev + 0.10)), 0.80))
            if not is_multi and prior_raw:
                readings.append(("prior", prior_raw, max(0.55, prior_conf), 0.90))

            val, conf = _ensemble_vote(readings, grade)
            if val is not None:
                sub_results.append((val, conf))

        if not sub_results:
            if not cell.get("raw"):
                cell.update(raw="", confidence=0.0, blank=False)
            else:
                cell["confidence"] = min(float(cell.get("confidence", 0.0)), 0.65)
            continue

        if len(sub_results) == 1:
            val, conf = sub_results[0]
            cell.update(raw=val, confidence=round(conf, 4), blank=False)
        else:
            # Rule: when 1 cell contains 2+ scores (e.g. '4,2' and '7,5'), pick the HIGHER numeric score!
            numeric_cands = []
            for val, conf in sub_results:
                if val not in ("Đ", "CĐ"):
                    try:
                        numeric_cands.append((Decimal(val), val, conf))
                    except Exception:
                        pass
            if numeric_cands:
                numeric_cands.sort(key=lambda item: (-item[0], -item[2]))
                _, best_val, best_conf = numeric_cands[0]
                cell.update(raw=best_val, confidence=round(best_conf, 4), blank=False)
            else:
                best_pair = max(sub_results, key=lambda x: (1 if x[0] == "Đ" else 0, x[1]))
                cell.update(raw=best_pair[0], confidence=round(best_pair[1], 4), blank=False)

    return {**scan, "rows": rows}
