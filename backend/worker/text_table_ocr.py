"""Angle-invariant, perspective-rectifying text-anchored OCR table reader.

Used as an automatic fallback when rigid straight-line grid detection fails due to
heavy tilt, arbitrary rotation (0..360 deg), trapezoidal perspective, curved notebook
spines, plastic sleeves, clipped outer borders, or short top-of-page tables.
"""
import math
import re
import unicodedata

import cv2
import numpy as np
from PIL import Image, ImageOps


CANONICAL_LABELS = {
    "ordinal": "STT",
    "studentId": "Mã học sinh",
    "studentName": "Họ và tên học sinh",
    "birthDate": "Ngày sinh",
    "homeroom": "Lớp",
    "sheetCount": "Số tờ",
    "note": "Ghi chú",
    "score:regular:1": "ĐĐGtx",
    "score:regular:2": "ĐĐGtx 2",
    "score:regular:3": "ĐĐGtx 3",
    "score:regular:4": "ĐĐGtx 4",
    "score:midterm": "ĐĐGgk",
    "score:endterm": "ĐĐGck",
    "score:average": "ĐTB mhk",
    "score:average:1": "ĐTB học kỳ I",
    "score:average:2": "ĐTB học kỳ II",
    "score:average:year": "ĐTB cả năm",
    "score:reassessment": "Đánh giá lại",
    "score:component:1": "Điểm TP 1",
    "score:component:2": "Điểm TP 2",
    "score:exam": "Điểm thi",
}

DATE_RE = re.compile(r"\b\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}\b")
FOOTER_TOKENS = (
    "sohocsinhdat",
    "sohocsinh",
    "tyle",
    "chuadat",
    "chawd",
    "tongso",
    "tongcong",
    "giaovien",
    "kyten",
    "xacnhan",
)


def _fold_key(text):
    folded = unicodedata.normalize("NFD", str(text).casefold()).replace("đ", "d")
    return re.sub(r"[^a-z0-9]", "", folded)


def _is_footer_text(text):
    raw = str(text).strip()
    key = _fold_key(raw)
    if not key:
        return False
    if any(tok in key for tok in FOOTER_TOKENS):
        return True
    if re.fullmatch(r"(?:sl|tl|fl)[0o]?(?:[0-9]{0,3})?", key) and (":" in raw or "." in raw or "%" in raw or raw.upper().startswith(("SL", "TL", "FL"))):
        return True
    if raw.startswith("-") and key in ("tot", "kha", "dat", "chuadat", "churadat", "chudat"):
        return True
    if "%" in raw and re.search(r"(?:tl|fl|ty)", key):
        return True
    return False


def _is_student_id_text(text):
    cleaned = re.sub(r"\s+", "", str(text))
    if DATE_RE.search(cleaned) or "/" in cleaned or "," in cleaned or "." in cleaned:
        return False
    digits = sum(c.isdigit() for c in cleaned)
    return digits >= 6 and digits >= len(cleaned) * 0.78


def _is_date_text(text):
    return bool(DATE_RE.search(str(text).strip()))


def _is_small_int(text):
    return bool(re.fullmatch(r"\s*[0-9]{1,3}[.)]?\s*", str(text)))


def _is_name_text(text):
    raw = str(text).strip()
    if len(raw) < 5 or len(raw) > 42:
        return False
    if _is_footer_text(raw) or _is_date_text(raw) or _is_student_id_text(raw):
        return False
    if any(ch.isdigit() for ch in raw):
        return False
    words = re.findall(r"[A-Za-zÀ-ỹ]{2,}", raw)
    if len(words) < 2:
        return False
    key = _fold_key(raw)
    if any(tok in key for tok in ("hovaten", "ngaysinh", "mahocsinh", "sodiem", "hocky", "hocki", "monhoc", "truong", "namhoc", "bangdiem", "danhgia")):
        return False
    return True


def _rotate_90(image, deg):
    h, w = image.shape[:2]
    deg = int(deg) % 360
    if deg == 90:
        rot = cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE)
        M = np.array([[0, -1, h - 1], [1, 0, 0], [0, 0, 1]], dtype="float32")
        return rot, M
    if deg == 180:
        rot = cv2.rotate(image, cv2.ROTATE_180)
        M = np.array([[-1, 0, w - 1], [0, -1, h - 1], [0, 0, 1]], dtype="float32")
        return rot, M
    if deg == 270:
        rot = cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
        M = np.array([[0, 1, 0], [-1, 0, w - 1], [0, 0, 1]], dtype="float32")
        return rot, M
    return image, np.eye(3, dtype="float32")


def _rotate_arbitrary(image, angle_deg):
    h, w = image.shape[:2]
    M2 = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), float(angle_deg), 1.0)
    cos_a, sin_a = abs(M2[0, 0]), abs(M2[0, 1])
    nw = int(round(h * sin_a + w * cos_a))
    nh = int(round(h * cos_a + w * sin_a))
    M2[0, 2] += (nw - w) / 2.0
    M2[1, 2] += (nh - h) / 2.0
    rot = cv2.warpAffine(image, M2, (nw, nh), flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))
    M3 = np.vstack([M2, [0.0, 0.0, 1.0]]).astype("float32")
    return rot, M3


def _crop_to_content(image, boxes, pad_frac=0.07):
    """Crop tightly around detected text boxes so RapidOCR runs at full native resolution."""
    h, w = image.shape[:2]
    if not boxes:
        return image, np.eye(3, dtype="float32")
    x0 = min(b["x0"] for b in boxes)
    y0 = min(b["y0"] for b in boxes)
    x1 = max(b["x1"] for b in boxes)
    y1 = max(b["y1"] for b in boxes)
    bw, bh = max(1.0, x1 - x0), max(1.0, y1 - y0)
    pad_x = max(90.0, bw * pad_frac)
    pad_y = max(90.0, bh * pad_frac)
    cx0 = max(0, int(math.floor(x0 - pad_x)))
    cy0 = max(0, int(math.floor(y0 - pad_y)))
    cx1 = min(w, int(math.ceil(x1 + pad_x)))
    cy1 = min(h, int(math.ceil(y1 + pad_y)))
    # Only crop if it meaningfully trims empty margins (saves resolution for Det.limit_side_len)
    if (cx1 - cx0) * (cy1 - cy0) >= w * h * 0.85:
        return image, np.eye(3, dtype="float32")
    if cx1 - cx0 < 200 or cy1 - cy0 < 120:
        return image, np.eye(3, dtype="float32")
    cropped = image[cy0:cy1, cx0:cx1]
    T = np.array([[1.0, 0.0, -float(cx0)], [0.0, 1.0, -float(cy0)], [0.0, 0.0, 1.0]], dtype="float32")
    return cropped, T


def _wrap_boxes(raw_items):
    boxes = []
    for idx, (pts, text, conf) in enumerate(raw_items):
        pts = np.asarray(pts, dtype="float32").reshape(4, 2)
        xs, ys = pts[:, 0], pts[:, 1]
        x0, x1 = float(xs.min()), float(xs.max())
        y0, y1 = float(ys.min()), float(ys.max())
        # Always measure angle along the LONGEST edge so DBNet vertex ordering never flips it 90 deg
        v1 = pts[1] - pts[0]
        v2 = pts[2] - pts[1]
        l1 = float(np.hypot(v1[0], v1[1]))
        l2 = float(np.hypot(v2[0], v2[1]))
        if l1 >= l2:
            long_v, edge_len, side_len = v1, l1, l2
        else:
            long_v, edge_len, side_len = v2, l2, l1
        angle = math.degrees(math.atan2(float(long_v[1]), float(long_v[0])))
        while angle > 90.0:
            angle -= 180.0
        while angle <= -90.0:
            angle += 180.0
        boxes.append({
            "idx": idx,
            "pts": pts,
            "text": text,
            "conf": float(conf),
            "cx": float(xs.mean()),
            "cy": float(ys.mean()),
            "x0": x0,
            "y0": y0,
            "x1": x1,
            "y1": y1,
            "w": max(1.0, x1 - x0),
            "h": max(1.0, y1 - y0),
            "edge_len": edge_len,
            "side_len": side_len,
            "angle": angle,
        })
    return boxes


def _dominant_text_angle(boxes):
    samples = []
    for b in boxes:
        if len(b["text"]) >= 3 and b["edge_len"] >= 35 and b["edge_len"] > b["side_len"] * 1.6:
            ang = b["angle"]
            while ang > 90:
                ang -= 180
            while ang <= -90:
                ang += 180
            if -45.0 <= ang <= 45.0:
                samples.append((ang, b["edge_len"]))
    if len(samples) < 3:
        return 0.0
    best_center = max(
        samples,
        key=lambda s: sum(w for a, w in samples if abs(a - s[0]) <= 4.0),
    )[0]
    cluster = [a for a, _ in samples if abs(a - best_center) <= 4.0]
    if len(cluster) < 3:
        return 0.0
    return float(np.median(cluster))


def _boxes_look_vertical(boxes):
    ratios = [b["w"] / max(1.0, b["h"]) for b in boxes if len(b["text"]) >= 4]
    if len(ratios) < 5:
        return False
    return float(np.median(ratios)) < 0.72


def _extract_header_candidates(boxes, column_role):
    candidates = []
    used_pairs = set()
    # 1. Vertically stacked 2-line headers (e.g. "DDG" + "gk", "DDG" + "ck", "DTB" + "mhk")
    for a in boxes:
        if a["conf"] < 0.35 or len(a["text"]) > 24:
            continue
        a_role = column_role(a["text"])
        for b in boxes:
            if a["idx"] == b["idx"] or b["conf"] < 0.35 or len(b["text"]) > 16:
                continue
            b_txt = b["text"].strip()
            # Never merge an already-recognized header (like "DDGtx") with Row 1 handwritten scores!
            if a_role is not None and not re.fullmatch(r"[1-4]|mhk|hk[12i]+|cn|gk|ck", _fold_key(b_txt)):
                continue
            if re.search(r"[0-9]{2,}", b_txt):
                continue
            dy = b["cy"] - a["cy"]
            max_h = max(a["h"], b["h"])
            max_w = max(a["w"], b["w"])
            if not (0.25 * max_h <= dy <= 2.4 * max_h):
                continue
            if abs(b["cx"] - a["cx"]) > max(max_w * 0.75, 22.0):
                continue
            merged = f"{a['text']} {b_txt}"
            role = column_role(merged)
            if role:
                x0, x1 = min(a["x0"], b["x0"]), max(a["x1"], b["x1"])
                y0, y1 = min(a["y0"], b["y0"]), max(a["y1"], b["y1"])
                candidates.append({
                    "role": role,
                    "raw": merged,
                    "cx": (x0 + x1) / 2.0,
                    "cy": (y0 + y1) / 2.0,
                    "x0": x0,
                    "x1": x1,
                    "y0": y0,
                    "y1": y1,
                    "h": y1 - y0,
                    "conf": min(a["conf"], b["conf"]),
                    "idxs": {a["idx"], b["idx"]},
                    "priority": 2,
                })
                used_pairs.add(a["idx"])
                used_pairs.add(b["idx"])

    # 2. Single-box headers
    for b in boxes:
        if b["conf"] < 0.40 or len(b["text"]) > 36:
            continue
        role = column_role(b["text"])
        if not role:
            continue
        # Avoid letting a bare "DTB" override a merged "DTB mhk"
        if b["idx"] in used_pairs and role in ("score:average", "score:general"):
            continue
        candidates.append({
            "role": role,
            "raw": b["text"],
            "cx": b["cx"],
            "cy": b["cy"],
            "x0": b["x0"],
            "x1": b["x1"],
            "y0": b["y0"],
            "y1": b["y1"],
            "h": b["h"],
            "conf": b["conf"],
            "idxs": {b["idx"]},
            "priority": 1,
        })
    return candidates


def _fit_header_line(candidates, img_w, img_h):
    if len(candidates) < 2:
        return None
    med_h = float(np.median([c["h"] for c in candidates]))
    tol = max(44.0, med_h * 2.5, img_h * 0.022)
    best = None
    for i in range(len(candidates)):
        for j in range(i + 1, len(candidates)):
            c1, c2 = candidates[i], candidates[j]
            dx = c2["cx"] - c1["cx"]
            if abs(dx) < max(40.0, img_w * 0.04):
                continue
            slope = (c2["cy"] - c1["cy"]) / dx
            if abs(slope) > 0.38:
                continue
            intercept = c1["cy"] - slope * c1["cx"]
            inliers = [c for c in candidates if abs(c["cy"] - (slope * c["cx"] + intercept)) <= tol]
            # Deduplicate overlapping boxes / duplicate roles
            inliers.sort(key=lambda c: (-c["priority"], -c["conf"]))
            chosen = []
            used_idxs = set()
            seen_roles = {}
            for c in inliers:
                if c["idxs"] & used_idxs:
                    continue
                if any(abs(c["cx"] - prev["cx"]) < max(20.0, min(c["x1"] - c["x0"], prev["x1"] - prev["x0"]) * 0.5) for prev in chosen):
                    continue
                if c["role"] in seen_roles and not c["role"].startswith("studentName"):
                    continue
                chosen.append(c)
                used_idxs |= c["idxs"]
                seen_roles[c["role"]] = True
            roles = {c["role"] for c in chosen}
            has_id = ("studentId" in roles) or ("ordinal" in roles)
            has_score = any(r.startswith("score:") for r in roles)
            has_meta = ("studentName" in roles) or ("birthDate" in roles)
            if len(chosen) < 2:
                continue
            if not (has_score or (has_id and has_meta)):
                continue
            score = (
                len(chosen) * 3.0
                + (2.5 if has_score else 0.0)
                + (2.0 if "studentId" in roles else 0.0)
                + (1.2 if has_id else 0.0)
                + (1.0 if has_meta else 0.0)
                + sum(c["conf"] for c in chosen) * 0.3
            )
            if best is None or score > best[0]:
                best = (score, slope, intercept, chosen)
    if best is None:
        return None
    _, slope, intercept, chosen = best
    chosen.sort(key=lambda c: c["cx"])
    # Refine line with least-squares on chosen headers
    if len(chosen) >= 2:
        xs = np.array([c["cx"] for c in chosen], dtype="float64")
        ys = np.array([c["cy"] for c in chosen], dtype="float64")
        if xs.max() - xs.min() > 40:
            slope, intercept = np.polyfit(xs, ys, 1)
    return float(slope), float(intercept), chosen


def _rescue_blurry_thcs_headers(boxes, img_w, img_h):
    """Recover standard 8-column THCS header layout on blurry short pages (e.g. STT + HOC KI + ID/footer)."""
    stt_box = None
    hk_box = None
    lop_box = None
    has_data_or_footer = False
    for b in boxes:
        key = _fold_key(b["text"])
        if key in ("stt", "tt") and b["cx"] < img_w * 0.45 and b["cy"] < img_h * 0.50:
            if stt_box is None or b["conf"] > stt_box["conf"]:
                stt_box = b
        elif re.search(r"h[o0q]ck[i1l]", key) and b["cx"] > img_w * 0.50 and b["cy"] < img_h * 0.50:
            if hk_box is None or b["conf"] > hk_box["conf"]:
                hk_box = b
        elif re.search(r"(?:lop|l0p|op)[0-9]", key) and b["cx"] < img_w * 0.45 and b["cy"] < img_h * 0.45:
            lop_box = b
        if _is_student_id_text(b["text"]) or _is_footer_text(b["text"]):
            has_data_or_footer = True
    if not (stt_box and hk_box and has_data_or_footer):
        return None
    span = hk_box["cx"] - stt_box["cx"]
    if span < img_w * 0.38:
        return None
    y_left = stt_box["cy"]
    # "HOC KI I" sits right above the DTB mhk header (~1 header height above)
    y_right = hk_box["cy"] + max(18.0, hk_box["h"] * 0.95)
    slope = (y_right - y_left) / span
    if abs(slope) > 0.30:
        return None
    intercept = y_left - slope * stt_box["cx"]
    # Proportions of the 8-column Vietnamese THCS gradebook from STT center to DTB mhk center
    layout = [
        (0.000, 0.045, "ordinal", "STT"),
        (0.072, 0.095, "studentId", "Mã học sinh"),
        (0.258, 0.250, "studentName", "Họ và tên học sinh"),
        (0.435, 0.090, "birthDate", "Ngày sinh"),
        (0.655, 0.310, "score:regular:1", "ĐĐGtx"),
        (0.842, 0.070, "score:midterm", "ĐĐGgk"),
        (0.920, 0.070, "score:endterm", "ĐĐGck"),
        (0.995, 0.070, "score:average", "ĐTB mhk"),
    ]
    chosen = []
    hh = max(24.0, stt_box["h"] * 1.3)
    for frac, w_frac, role, label in layout:
        cx = stt_box["cx"] + frac * span
        cy = slope * cx + intercept
        hw = (w_frac * span) / 2.0
        chosen.append({
            "role": role,
            "raw": label,
            "cx": cx,
            "cy": cy,
            "x0": cx - hw,
            "x1": cx + hw,
            "y0": cy - hh / 2.0,
            "y1": cy + hh / 2.0,
            "h": hh,
            "conf": 0.70,
            "idxs": {stt_box["idx"]} if role == "ordinal" else set(),
            "priority": 1,
        })
    return float(slope), float(intercept), chosen


def _complete_missing_headers(headers, boxes, slope, intercept):
    headers = sorted(headers, key=lambda c: c["cx"])
    roles = [c["role"] for c in headers]

    def _make_hdr(role, label, cx, w, h):
        cy = slope * cx + intercept
        return {
            "role": role,
            "raw": label,
            "cx": cx,
            "cy": cy,
            "x0": cx - w / 2.0,
            "x1": cx + w / 2.0,
            "y0": cy - h / 2.0,
            "y1": cy + h / 2.0,
            "h": h,
            "conf": 0.78,
            "idxs": set(),
            "priority": 1,
        }

    # -1. Recover missing studentId or birthDate directly from crisp data columns (e.g. blurred header text)
    hdr_h_med = float(np.median([c["h"] for c in headers])) if headers else 24.0
    if "studentId" not in roles:
        name_x = next((c["cx"] for c in headers if c["role"] == "studentName"), float("inf"))
        id_cands = [
            b for b in boxes
            if _is_student_id_text(b["text"])
            and (b["cy"] - (slope * b["cx"] + intercept)) > hdr_h_med * 0.5
            and b["cx"] < name_x
        ]
        if len(id_cands) >= 3:
            id_cands.sort(key=lambda b: b["cy"])
            top_ids = id_cands[:min(6, len(id_cands))]
            ix = float(np.median([b["cx"] for b in top_ids]))
            iw = max(65.0, float(np.median([b["w"] for b in top_ids])) * 1.1)
            if not any(abs(c["cx"] - ix) < iw * 0.55 for c in headers):
                headers.append(_make_hdr("studentId", "Mã học sinh", ix, iw, hdr_h_med))
                headers.sort(key=lambda c: c["cx"])
                roles = [c["role"] for c in headers]

    if "birthDate" not in roles:
        dt_cands = [
            b for b in boxes
            if _is_date_text(b["text"]) and (b["cy"] - (slope * b["cx"] + intercept)) > hdr_h_med * 0.5
        ]
        if len(dt_cands) >= 3:
            dt_cands.sort(key=lambda b: b["cy"])
            top_dts = dt_cands[:min(6, len(dt_cands))]
            dx = float(np.median([b["cx"] for b in top_dts]))
            dw = max(65.0, float(np.median([b["w"] for b in top_dts])) * 1.1)
            if not any(abs(c["cx"] - dx) < dw * 0.55 for c in headers):
                headers.append(_make_hdr("birthDate", "Ngày sinh", dx, dw, hdr_h_med))
                headers.sort(key=lambda c: c["cx"])
                roles = [c["role"] for c in headers]

    # 0. Recover missing studentName from actual name data boxes (works with OR without studentId/birthDate!)
    if "studentName" not in roles:
        if "studentId" in roles and "birthDate" in roles:
            idx_id = roles.index("studentId")
            idx_dt = roles.index("birthDate")
            if idx_dt == idx_id + 1:
                id_c, dt_c = headers[idx_id], headers[idx_dt]
                gap = dt_c["cx"] - id_c["cx"]
                if gap > max(150.0, (id_c["x1"] - id_c["x0"]) * 2.0):
                    nx = (id_c["cx"] + dt_c["cx"]) / 2.0
                    headers.insert(idx_dt, _make_hdr("studentName", "Họ và tên học sinh", nx, gap * 0.55, id_c["h"]))
                    roles = [c["role"] for c in headers]
        if "studentName" not in roles:
            first_score_x = min(
                (c["x0"] for c in headers if c["role"].startswith("score:")),
                default=float("inf"),
            )
            name_cands = [
                b for b in boxes
                if _is_name_text(b["text"])
                and (b["cy"] - (slope * b["cx"] + intercept)) > hdr_h_med * 0.5
                and b["cx"] < first_score_x
            ]
            if len(name_cands) >= 3:
                name_cands.sort(key=lambda b: b["cy"])
                top_names = name_cands[:min(10, len(name_cands))]
                nx0 = float(np.percentile([b["x0"] for b in top_names], 15))
                nx1 = float(np.percentile([b["x1"] for b in top_names], 85))
                nx = (nx0 + nx1) / 2.0
                nw = max(110.0, nx1 - nx0)
                if not any(abs(c["cx"] - nx) < nw * 0.45 for c in headers):
                    headers.append(_make_hdr("studentName", "Họ và tên học sinh", nx, nw, hdr_h_med))
                    headers.sort(key=lambda c: c["cx"])
                    roles = [c["role"] for c in headers]

    # 0b. Recover missing ĐĐGtx between rightmost metadata col (birthDate / studentName / studentId / ordinal)
    # and the first narrow score col (ĐĐGgk / ĐĐGck / ĐTB mhk) — handles sheets with OR without birthDate!
    if "score:regular:1" not in roles:
        next_sc_idx = next((k for k, r in enumerate(roles) if r.startswith("score:")), -1)
        if next_sc_idx >= 1:
            meta_c = headers[next_sc_idx - 1]
            sc_c = headers[next_sc_idx]
            if meta_c["role"] in ("birthDate", "studentName", "studentId", "ordinal"):
                # Estimate narrow score column width from adjacent score headers if available
                narrow_w = None
                if next_sc_idx + 1 < len(headers) and roles[next_sc_idx + 1].startswith("score:"):
                    narrow_w = abs(headers[next_sc_idx + 1]["cx"] - sc_c["cx"])
                if not narrow_w or narrow_w < 30.0:
                    narrow_w = max(55.0, (sc_c["x1"] - sc_c["x0"]) * 1.35)
                tx_left_est = meta_c["x1"] + 6.0
                tx_right_est = sc_c["cx"] - narrow_w * 0.52
                gap_span = tx_right_est - tx_left_est
                if gap_span >= max(130.0, narrow_w * 2.0):
                    tx_x = (tx_left_est + tx_right_est) / 2.0
                    headers.insert(
                        next_sc_idx,
                        _make_hdr("score:regular:1", "ĐĐGtx", tx_x, gap_span * 0.85, meta_c["h"]),
                    )
                    roles = [c["role"] for c in headers]

    # 1. Recover missing ĐĐGgk and/or ĐĐGck between ĐĐGtx and ĐTB mhk (standard THCS 8-col layout)
    if "score:regular:1" in roles and "score:average" in roles:
        idx_tx = roles.index("score:regular:1")
        idx_avg = roles.index("score:average")
        avg_c = headers[idx_avg]
        gap = avg_c["cx"] - headers[idx_tx]["cx"]
        if "score:midterm" not in roles and "score:endterm" not in roles and idx_avg == idx_tx + 1:
            # Standard THCS spacing: ĐĐGtx center -> ĐĐGgk -> ĐĐGck -> ĐTB mhk
            unit = max(65.0, min(120.0, gap * 0.23))
            if gap > unit * 2.6:
                gx = avg_c["cx"] - 2.0 * unit
                cx_ck = avg_c["cx"] - unit
                gw = max(45.0, avg_c["x1"] - avg_c["x0"])
                headers.insert(idx_avg, _make_hdr("score:midterm", "ĐĐGgk", gx, gw, avg_c["h"]))
                headers.insert(idx_avg + 1, _make_hdr("score:endterm", "ĐĐGck", cx_ck, gw, avg_c["h"]))
                roles = [c["role"] for c in headers]

    if "score:regular:1" in roles and "score:endterm" in roles and "score:midterm" not in roles:
        idx_tx = roles.index("score:regular:1")
        idx_ck = roles.index("score:endterm")
        if idx_ck == idx_tx + 1:
            unit = None
            if "score:average" in roles:
                idx_avg = roles.index("score:average")
                if idx_avg == idx_ck + 1:
                    unit = headers[idx_avg]["cx"] - headers[idx_ck]["cx"]
            if unit is None:
                unit = (headers[idx_ck]["cx"] - headers[idx_tx]["cx"]) * 0.28
            if unit and headers[idx_ck]["cx"] - headers[idx_tx]["cx"] > unit * 1.85:
                gx = headers[idx_ck]["cx"] - unit
                headers.insert(idx_ck, _make_hdr("score:midterm", "ĐĐGgk", gx, headers[idx_ck]["x1"] - headers[idx_ck]["x0"], headers[idx_ck]["h"]))
                roles = [c["role"] for c in headers]

    # 1b. Recover missing ĐĐGck and ĐTB mhk to the right of ĐĐGgk when standard THCS headers exist
    if "score:regular:1" in roles and "score:midterm" in roles:
        idx_tx = roles.index("score:regular:1")
        idx_gk = roles.index("score:midterm")
        gk_c = headers[idx_gk]
        unit = (headers[roles.index("score:endterm")]["cx"] - gk_c["cx"]) if "score:endterm" in roles else max(70.0, (gk_c["cx"] - headers[idx_tx]["cx"]) * 0.40)
        gw = max(45.0, gk_c["x1"] - gk_c["x0"])
        if "score:endterm" not in roles:
            ck_x = gk_c["cx"] + unit
            # Only add if there's a DDG/DTB/HOC KI box or table room near ck_x
            if any(abs(b["cx"] - ck_x) < unit * 0.9 and abs(b["cy"] - (slope * b["cx"] + intercept)) < 85 for b in boxes):
                headers.insert(idx_gk + 1, _make_hdr("score:endterm", "ĐĐGck", ck_x, gw, gk_c["h"]))
                roles = [c["role"] for c in headers]
        if "score:endterm" in roles and "score:average" not in roles:
            idx_ck = roles.index("score:endterm")
            # Never invent ĐTB mhk if a note/Nhận xét column already follows ĐĐGck!
            has_note_after = idx_ck + 1 < len(roles) and roles[idx_ck + 1] == "note"
            if not has_note_after:
                ck_c = headers[idx_ck]
                avg_x = ck_c["cx"] + (ck_c["cx"] - gk_c["cx"])
                # Require an actual ĐTB/TB header token near avg_x (not just "HỌC KỲ I" above "Nhận xét"!)
                if any(
                    abs(b["cx"] - avg_x) < unit * 0.9
                    and abs(b["cy"] - (slope * b["cx"] + intercept)) < 85
                    and re.search(r"(?:dtb|tb|trungbinh|mhk)", _fold_key(b["text"]))
                    for b in boxes
                ):
                    headers.insert(idx_ck + 1, _make_hdr("score:average", "ĐTB mhk", avg_x, gw, ck_c["h"]))
                    roles = [c["role"] for c in headers]

    # 2. Recover missing STT when a clean column of small sequential integers sits left of studentId or studentName
    if "ordinal" not in roles and roles and roles[0] in ("studentId", "studentName"):
        left_col = headers[0]
        ref_w = min(130.0, max(45.0, left_col["x1"] - left_col["x0"]))
        left_nums = []
        for b in boxes:
            y_hdr = slope * b["cx"] + intercept
            if b["cy"] <= y_hdr + left_col["h"] * 0.4:
                continue
            if _is_small_int(b["text"]) and (left_col["x0"] - ref_w * 1.6) <= b["cx"] <= (left_col["x0"] - 4.0):
                left_nums.append(b)
        if len(left_nums) >= 3:
            sx = float(np.median([b["cx"] for b in left_nums[:8]]))
            headers.insert(0, _make_hdr("ordinal", "STT", sx, 40.0, left_col["h"]))
    return headers


def _track_column_rail(boxes, start_x, y_header_fn, footer_y_rel, predicate, max_dx_step, min_y_margin):
    """Track a column top-to-bottom even when trapezoidal perspective drifts x smoothly."""
    cands = []
    for b in boxes:
        y_rel = b["cy"] - y_header_fn(b["cx"])
        if y_rel < min_y_margin:
            continue
        if footer_y_rel is not None and y_rel >= footer_y_rel:
            continue
        if predicate(b):
            cands.append((y_rel, b))
    cands.sort(key=lambda item: item[0])
    if not cands:
        return []
    rail = []
    cur_x = start_x
    dx_per_y = 0.0
    last_y = 0.0
    for y_rel, b in cands:
        pred_x = cur_x + dx_per_y * (y_rel - last_y)
        tol = max_dx_step * (1.4 if not rail else 1.0)
        if abs(b["cx"] - pred_x) <= tol:
            if rail and abs(y_rel - rail[-1][0]) < max(8.0, b["h"] * 0.5):
                continue
            rail.append((y_rel, b))
            if len(rail) >= 2:
                ys_r = np.array([r[1]["cy"] for r in rail[-8:]], dtype="float64")
                xs_r = np.array([r[1]["cx"] for r in rail[-8:]], dtype="float64")
                if ys_r.max() - ys_r.min() > 30:
                    dx_per_y = float(np.clip(np.polyfit(ys_r, xs_r, 1)[0], -0.28, 0.28))
            cur_x = b["cx"]
            last_y = y_rel
    return rail


def _compute_perspective_rectification(headers, boxes, slope, intercept, footer_y_rel, img_w, img_h):
    """Build a 3x3 homography H_rect that unwarps trapezoidal perspective into a flat table."""
    y_hdr = lambda x: slope * x + intercept
    hdr_h = float(np.median([c["h"] for c in headers]))
    min_y_margin = max(14.0, hdr_h * 0.55)
    role_map = {c["role"]: c for c in headers}

    # Track left rail (studentId, fallback ordinal) and right rail (birthDate, fallback score:midterm with strict sanity bound)
    left_rail, c_l = [], None
    if "studentId" in role_map:
        c = role_map["studentId"]
        left_rail = _track_column_rail(
            boxes, c["cx"], y_hdr, footer_y_rel,
            lambda b: _is_student_id_text(b["text"]),
            max(85.0, (c["x1"] - c["x0"]) * 0.95), min_y_margin,
        )
        c_l = c
    if len(left_rail) < 3 and "ordinal" in role_map:
        c = role_map["ordinal"]
        left_rail = _track_column_rail(
            boxes, c["cx"], y_hdr, footer_y_rel,
            lambda b: _is_small_int(b["text"]),
            max(55.0, (c["x1"] - c["x0"]) * 1.1), min_y_margin,
        )
        c_l = c

    right_rail, c_r = [], None
    used_score_rail = False
    if "birthDate" in role_map:
        c = role_map["birthDate"]
        right_rail = _track_column_rail(
            boxes, c["cx"], y_hdr, footer_y_rel,
            lambda b: _is_date_text(b["text"]),
            max(85.0, (c["x1"] - c["x0"]) * 0.95), min_y_margin,
        )
        c_r = c
    if len(right_rail) < 3 and "score:midterm" in role_map:
        c = role_map["score:midterm"]
        right_rail = _track_column_rail(
            boxes, c["cx"], y_hdr, footer_y_rel,
            lambda b: bool(re.search(r"[0-9]", str(b["text"]))),
            max(65.0, (c["x1"] - c["x0"]) * 1.15), min_y_margin,
        )
        c_r = c
        used_score_rail = True

    # Use true 4-corner perspective homography whenever both rails span >= 3 rows & >= 140px
    H_raw = None
    if len(left_rail) >= 3 and len(right_rail) >= 3 and c_l is not None and c_r is not None:
        id_rail, dt_rail = left_rail, right_rail
        ys_l = np.array([r[1]["cy"] for r in id_rail], dtype="float64")
        xs_l = np.array([r[1]["cx"] for r in id_rail], dtype="float64")
        ys_r = np.array([r[1]["cy"] for r in dt_rail], dtype="float64")
        xs_r = np.array([r[1]["cx"] for r in dt_rail], dtype="float64")
        span_l = float(ys_l.max() - ys_l.min())
        span_r = float(ys_r.max() - ys_r.min())
        if span_l >= 140.0 and span_r >= 140.0 and abs(c_r["cx"] - c_l["cx"]) >= 120.0:
            # Fit left & right rail lines x(y)
            al, bl = np.polyfit(ys_l, xs_l, 1)
            ar, br = np.polyfit(ys_r, xs_r, 1)
            step_l = float(np.median(np.diff(ys_l))) if len(ys_l) >= 2 else 40.0
            step_r = float(np.median(np.diff(ys_r))) if len(ys_r) >= 2 else 40.0
            step = max(14.0, float(np.median([step_l, step_r])))
            y_tl = y_hdr(c_l["cx"])
            y_tr = y_hdr(c_r["cx"])

            # Find exact bottom-row vertical slope (dy_bot = yR - yL) via RANSAC on bottom rows
            bot_l = id_rail[-10:]
            bot_r = dt_rail[-10:]
            dx_bot = float((ar * ys_r[-1] + br) - (al * ys_l[-1] + bl))
            dy_cands = []
            for _, bl_b in bot_l:
                for _, br_b in bot_r:
                    d_y = br_b["cy"] - bl_b["cy"]
                    if abs(d_y) <= max(60.0, abs(dx_bot) * 0.22):
                        dy_cands.append(d_y)
            if dy_cands:
                # Pick dy_bot with most inlier pairs (breaking ties toward smaller |slope|)
                best_dy = max(
                    dy_cands,
                    key=lambda d: (
                        sum(1 for _, bl_b in bot_l if any(abs((br_b["cy"] - bl_b["cy"]) - d) <= step * 0.28 for _, br_b in bot_r)),
                        -abs(d) / max(1.0, abs(dx_bot)),
                    ),
                )
                inlier_ds = [
                    br_b["cy"] - bl_b["cy"]
                    for _, bl_b in bot_l
                    for _, br_b in bot_r
                    if abs((br_b["cy"] - bl_b["cy"]) - best_dy) <= step * 0.28
                ]
                dy_bot = float(np.median(inlier_ds)) if inlier_ds else best_dy
            else:
                dy_bot = slope * dx_bot

            y_bl = float(ys_l[-1])
            y_br = y_bl + dy_bot
            # If Date rail extends cleanly 1..2 rows past ID rail, extend both together
            if ys_r[-1] - y_br > step * 0.65:
                extra = min(2, round((ys_r[-1] - y_br) / step))
                y_bl += extra * step
                y_br += extra * step
            x_tl = float(al * y_tl + bl)
            x_tr = float(ar * y_tr + br)
            x_bl = float(al * y_bl + bl)
            x_br = float(ar * y_br + br)
            if x_tr - x_tl > 100 and x_br - x_bl > 100 and y_bl - y_tl > 140 and y_br - y_tr > 140:
                src = np.array([[x_tl, y_tl], [x_tr, y_tr], [x_br, y_br], [x_bl, y_bl]], dtype="float32")
                w_rect = max(x_tr - x_tl, x_br - x_bl)
                h_rect = max(y_bl - y_tl, y_br - y_tr)
                u0, v0 = x_tl, y_tl
                dst = np.array([
                    [u0, v0],
                    [u0 + w_rect, v0],
                    [u0 + w_rect, v0 + h_rect],
                    [u0, v0 + h_rect],
                ], dtype="float32")
                H_cand = cv2.getPerspectiveTransform(src, dst)
                # Guard against corrupted projective warps when using handwritten score rails
                proj_ok = (not used_score_rail) or (abs(float(H_cand[2, 0])) < 6e-5 and abs(float(H_cand[2, 1])) < 6e-5)
                # Verify headers stay strictly ordered left-to-right under H_cand
                h_pts = np.array([[[c["cx"], c["cy"]] for c in headers]], dtype="float32")
                h_proj = cv2.perspectiveTransform(h_pts, H_cand)[0]
                if proj_ok and all(h_proj[i + 1, 0] > h_proj[i, 0] + 10 for i in range(len(headers) - 1)):
                    H_raw = H_cand.astype("float32")

    if H_raw is None:
        # Clean affine rotation aligning the header slope to horizontal
        ang_deg = math.degrees(math.atan(slope))
        M2 = cv2.getRotationMatrix2D((img_w / 2.0, img_h / 2.0), ang_deg, 1.0)
        H_raw = np.vstack([M2, [0.0, 0.0, 1.0]]).astype("float32")

    # Compute bounding box in rectified space covering all headers and data boxes
    pts_all = [np.array([[c["x0"], c["y0"]], [c["x1"], c["y1"]]], dtype="float32") for c in headers]
    for b in boxes:
        y_rel = b["cy"] - y_hdr(b["cx"])
        if -hdr_h * 1.5 <= y_rel and (footer_y_rel is None or y_rel <= footer_y_rel + hdr_h):
            pts_all.append(b["pts"])
    stacked = np.vstack(pts_all).reshape(-1, 1, 2).astype("float32")
    proj = cv2.perspectiveTransform(stacked, H_raw).reshape(-1, 2)
    pad = 80.0
    u_min = float(proj[:, 0].min()) - pad
    v_min = float(proj[:, 1].min()) - pad
    u_max = float(proj[:, 0].max()) + pad
    v_max = float(proj[:, 1].max()) + pad
    out_w = int(np.clip(round(u_max - u_min), 400, 4200))
    out_h = int(np.clip(round(v_max - v_min), 200, 5200))
    shift = np.array([[1.0, 0.0, -u_min], [0.0, 1.0, -v_min], [0.0, 0.0, 1.0]], dtype="float32")
    H_rect = (shift @ H_raw).astype("float32")
    return H_rect, out_w, out_h


def _project_pts(pts, H):
    arr = np.asarray(pts, dtype="float32").reshape(-1, 1, 2)
    return cv2.perspectiveTransform(arr, H).reshape(-1, 2)


def _cell_has_ink(crop, min_pixels=18, is_score=False):
    if crop is None or crop.size == 0 or min(crop.shape[:2]) < 6:
        return False
    h, w = crop.shape[:2]
    if is_score:
        ix = min(max(3, int(round(w * 0.07))), max(2, w // 6))
        iy = min(max(2, int(round(h * 0.10))), max(2, h // 6))
        inner = crop[iy:h - iy, ix:w - ix]
        if inner.size and min(inner.shape[:2]) >= 5:
            crop = inner
            h, w = crop.shape[:2]
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    bg = float(np.percentile(gray, 82))
    level = min(176.0, max(75.0, bg - 30.0))
    b_ch, g_ch, r_ch = cv2.split(crop)
    blue_ink = (b_ch.astype("int16") - r_ch.astype("int16") > 14) & (gray < min(225.0, bg - 14.0))
    red_ink = (
        (r_ch.astype("int16") - b_ch.astype("int16") > 16)
        & (r_ch.astype("int16") - g_ch.astype("int16") > 10)
        & (gray < min(230.0, bg - 10.0))
    )
    mask = ((gray < level) | blue_ink | red_ink).astype("uint8")
    _, _, stats, _ = cv2.connectedComponentsWithStats(mask)
    ink_total = 0
    max_comp_h = 0
    edge_x = max(3, int(round(w * 0.08)))
    edge_y = max(2, int(round(h * 0.10)))
    for x, y, cw, ch, area in stats[1:]:
        if (x <= edge_x or x + cw >= w - edge_x) and cw <= max(5, int(w * 0.14)) and ch > h * 0.50:
            continue
        if (y <= edge_y or y + ch >= h - edge_y) and ch <= max(5, int(h * 0.16)) and cw > w * 0.50:
            continue
        if cw <= 3 and ch > h * 0.72 and area < ch * 2.6:
            continue
        if ch <= 3 and cw > w * 0.72 and area < cw * 2.6:
            continue
        if area >= 4:
            ink_total += int(area)
            if ch > max_comp_h:
                max_comp_h = int(ch)
    if is_score and max_comp_h < max(5, int(h * 0.18)):
        return False
    return ink_total >= min_pixels


def _detect_text_fast(image, detect_text, max_side=1850):
    """Run full-page text detection at a capped resolution (~4-5x faster on 12MP photos) and scale coords back."""
    h, w = image.shape[:2]
    longest = max(h, w)
    if longest <= max_side:
        return detect_text(image)
    scale = max_side / float(longest)
    small = cv2.resize(
        image,
        (max(32, int(round(w * scale))), max(32, int(round(h * scale)))),
        interpolation=cv2.INTER_AREA,
    )
    items = detect_text(small)
    inv_x = w / float(small.shape[1])
    inv_y = h / float(small.shape[0])
    scaled = []
    for pts, txt, conf in items:
        p = np.asarray(pts, dtype="float32").copy()
        p[:, 0] *= inv_x
        p[:, 1] *= inv_y
        scaled.append((p, txt, conf))
    return scaled


def _canonical_label(role, raw):
    if role == "score:regular:1":
        if re.search(r"1\b", str(raw)):
            return "ĐĐGtx 1"
        return "ĐĐGtx"
    return CANONICAL_LABELS.get(role, str(raw).strip() or role)


def _evaluate_orientation(bgr, base_deg, detect_text, column_role):
    rot_img, M_base = _rotate_90(bgr, base_deg)
    raw = _detect_text_fast(rot_img, detect_text)
    boxes = _wrap_boxes(raw)
    if len(boxes) < 4:
        return None
    vertical_hint = _boxes_look_vertical(boxes)
    M_total = M_base
    if not vertical_hint:
        dom_ang = _dominant_text_angle(boxes)
        if 6.0 < abs(dom_ang) <= 45.0:
            rot_img, M_fine = _rotate_arbitrary(rot_img, dom_ang)
            M_total = (M_fine @ M_total).astype("float32")
            # Project Pass-1 boxes into rotated canvas and crop out huge white rotation margins!
            proj_boxes = []
            for b in boxes:
                p = _project_pts(b["pts"], M_fine)
                proj_boxes.append({
                    "x0": float(p[:, 0].min()), "y0": float(p[:, 1].min()),
                    "x1": float(p[:, 0].max()), "y1": float(p[:, 1].max()),
                })
            rot_img, T_crop = _crop_to_content(rot_img, proj_boxes, pad_frac=0.09)
            M_total = (T_crop @ M_total).astype("float32")
            boxes = _wrap_boxes(_detect_text_fast(rot_img, detect_text))
            if len(boxes) < 4:
                return None

    h_img, w_img = rot_img.shape[:2]
    cands = _extract_header_candidates(boxes, column_role)
    fitted = _fit_header_line(cands, w_img, h_img)
    used_blurry_rescue = False
    if fitted is None:
        fitted = _rescue_blurry_thcs_headers(boxes, w_img, h_img)
        used_blurry_rescue = fitted is not None
    if fitted is None:
        return {
            "valid": False,
            "vertical_hint": vertical_hint,
            "upside_down": False,
            "score": 0.0,
        }
    slope, intercept, headers = fitted
    headers = _complete_missing_headers(headers, boxes, slope, intercept)
    y_hdr = lambda x: slope * x + intercept

    # Detect upside-down orientation (headers sit below the student rows!)
    above_data = 0
    below_data = 0
    for b in boxes:
        if _is_student_id_text(b["text"]) or _is_date_text(b["text"]) or _is_name_text(b["text"]):
            if b["cy"] < y_hdr(b["cx"]) - 20.0:
                above_data += 1
            elif b["cy"] > y_hdr(b["cx"]) + 15.0:
                below_data += 1
    if above_data >= 2 and above_data > below_data:
        return {
            "valid": False,
            "vertical_hint": False,
            "upside_down": True,
            "score": 0.0,
        }

    roles = {c["role"] for c in headers}
    has_score = any(r.startswith("score:") for r in roles)
    score = (
        len(headers) * 3.0
        + (4.0 if has_score else 0.0)
        + min(15, below_data) * 0.6
        - (4.0 if used_blurry_rescue else 0.0)
    )
    return {
        "valid": True,
        "vertical_hint": False,
        "upside_down": False,
        "score": score,
        "rot_img": rot_img,
        "M_canvas": M_total,
        "boxes": boxes,
        "slope": slope,
        "intercept": intercept,
        "headers": headers,
        "used_blurry_rescue": used_blurry_rescue,
    }


def scan_report_by_text(payload, *, detect_text, recognize, grade, column_role):
    """Detect and extract a score table from arbitrary-angle / perspective-skewed photos."""
    with Image.open(payload["path"]) as original:
        rgb = np.asarray(ImageOps.exif_transpose(original).convert("RGB"))
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    orig_h, orig_w = bgr.shape[:2]

    # Step 1: Find upright orientation (0 -> fast path; auto-try 180 / 90 / 270 as needed)
    best = None
    ev0 = _evaluate_orientation(bgr, 0, detect_text, column_role)
    if ev0 and ev0["valid"] and not ev0["used_blurry_rescue"]:
        best = ev0
    else:
        if ev0 and ev0["valid"]:
            best = ev0
        order = [180, 90, 270] if (ev0 and ev0.get("upside_down")) else (
            [90, 270, 180] if (ev0 and ev0.get("vertical_hint")) else [90, 270, 180]
        )
        for deg in order:
            ev = _evaluate_orientation(bgr, deg, detect_text, column_role)
            if ev and ev["valid"] and (best is None or ev["score"] > best["score"]):
                best = ev
                if not ev["used_blurry_rescue"] and ev["score"] >= 18.0:
                    break

    if best is None or not best["valid"]:
        return {
            "columns": [],
            "rows": [],
            "warnings": ["Chưa xác định được lưới và tiêu đề STT, mã hoặc điểm trên ảnh."],
        }

    rot_img = best["rot_img"]
    M_canvas = best["M_canvas"]
    boxes = best["boxes"]
    slope = best["slope"]
    intercept = best["intercept"]
    headers = best["headers"]
    used_blurry_rescue = best["used_blurry_rescue"]
    h_img, w_img = rot_img.shape[:2]
    y_hdr = lambda x: slope * x + intercept
    hdr_h = float(np.median([c["h"] for c in headers]))

    # Step 2: Detect footer ceiling (e.g. "Số học sinh đạt", "SL:0", "TL:0%")
    footer_rels = []
    for b in boxes:
        y_rel = b["cy"] - y_hdr(b["cx"])
        if y_rel > max(40.0, hdr_h * 1.6) and _is_footer_text(b["text"]):
            footer_rels.append(y_rel - b["h"] * 0.55)
    footer_y_rel = min(footer_rels) if footer_rels else None

    # Step 3: Rectify trapezoidal perspective into a flat rectangular table image
    H_rect, out_w, out_h = _compute_perspective_rectification(
        headers, boxes, slope, intercept, footer_y_rel, w_img, h_img,
    )
    flat_img = cv2.warpPerspective(
        rot_img, H_rect, (out_w, out_h), flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255),
    )
    if used_blurry_rescue:
        # Mild unsharp mask helps blurry short-table crops
        blur = cv2.GaussianBlur(flat_img, (0, 0), 1.2)
        flat_img = cv2.addWeighted(flat_img, 1.5, blur, -0.5, 0)

    H_total = (H_rect @ M_canvas).astype("float32")
    H_inv = np.linalg.inv(H_total).astype("float32")

    # Project headers and all boxes into flat rectified space
    rect_headers = []
    header_box_idxs = set()
    for c in headers:
        header_box_idxs |= c["idxs"]
        pts = _project_pts([[c["x0"], c["y0"]], [c["x1"], c["y0"]], [c["x1"], c["y1"]], [c["x0"], c["y1"]]], H_rect)
        rect_headers.append({
            **c,
            "u": float(pts[:, 0].mean()),
            "v": float(pts[:, 1].mean()),
            "u0": float(pts[:, 0].min()),
            "u1": float(pts[:, 0].max()),
            "v0": float(pts[:, 1].min()),
            "v1": float(pts[:, 1].max()),
        })
    v_header_mid = float(np.median([c["v"] for c in rect_headers]))
    hdr_rect_h = max(16.0, float(np.median([c["v1"] - c["v0"] for c in rect_headers])))
    v_header_bot = v_header_mid + min(hdr_rect_h * 0.48, 19.0)

    rect_boxes = []
    footer_v_cut = None
    for b in boxes:
        if b["idx"] in header_box_idxs:
            continue
        p = _project_pts(b["pts"], H_rect)
        u0, u1 = float(p[:, 0].min()), float(p[:, 0].max())
        v0, v1 = float(p[:, 1].min()), float(p[:, 1].max())
        uc, vc = float(p[:, 0].mean()), float(p[:, 1].mean())
        if vc > v_header_bot + hdr_rect_h * 0.5 and _is_footer_text(b["text"]):
            cand_v = v0 - 4.0
            footer_v_cut = cand_v if footer_v_cut is None else min(footer_v_cut, cand_v)
            continue
        rect_boxes.append({
            **b,
            "u": uc,
            "v": vc,
            "u0": u0,
            "u1": u1,
            "v0": v0,
            "v1": v1,
            "uw": max(1.0, u1 - u0),
            "vh": max(1.0, v1 - v0),
        })

    # Keep only boxes strictly inside the data band (below headers, above footer)
    data_boxes = [
        b for b in rect_boxes
        if b["v"] > v_header_bot + 1.0 and (footer_v_cut is None or b["v"] < footer_v_cut)
    ]

    # Step 4: Data-driven column boundaries [col_left, col_right] in rectified space
    n_cols = len(rect_headers)
    # Initial rough half-intervals
    u_centers = [c["u"] for c in rect_headers]
    col_bounds = [[c["u0"], c["u1"]] for c in rect_headers]

    # Refine narrow typed columns from their actual data tokens
    id_boxes = [b for b in data_boxes if _is_student_id_text(b["text"])]
    dt_boxes = [b for b in data_boxes if _is_date_text(b["text"])]
    for i, c in enumerate(rect_headers):
        if c["role"] == "studentId":
            near = [b for b in id_boxes if abs(b["u"] - c["u"]) < max(90.0, (c["u1"] - c["u0"]) * 1.1)]
            if len(near) >= 2:
                col_bounds[i] = [
                    float(np.percentile([b["u0"] for b in near], 10)) - 6.0,
                    float(np.percentile([b["u1"] for b in near], 90)) + 6.0,
                ]
        elif c["role"] == "birthDate":
            near = [b for b in dt_boxes if abs(b["u"] - c["u"]) < max(90.0, (c["u1"] - c["u0"]) * 1.1)]
            if len(near) >= 2:
                col_bounds[i] = [
                    float(np.percentile([b["u0"] for b in near], 10)) - 6.0,
                    float(np.percentile([b["u1"] for b in near], 90)) + 6.0,
                ]
        elif c["role"] == "ordinal":
            near = [b for b in data_boxes if _is_small_int(b["text"]) and abs(b["u"] - c["u"]) < 55.0]
            if len(near) >= 2:
                col_bounds[i] = [
                    float(np.percentile([b["u0"] for b in near], 10)) - 10.0,
                    float(np.percentile([b["u1"] for b in near], 90)) + 10.0,
                ]
        elif c["role"] == "studentName":
            near = [b for b in data_boxes if _is_name_text(b["text"]) and abs(b["u"] - c["u"]) < max(160.0, (c["u1"] - c["u0"]) * 1.1)]
            if len(near) >= 2:
                col_bounds[i] = [
                    float(np.percentile([b["u0"] for b in near], 10)) - 6.0,
                    float(np.percentile([b["u1"] for b in near], 95)) + 12.0,
                ]

    # Resolve contiguous non-overlapping column edges [edges[0] .. edges[n_cols]]
    edges = [0.0] * (n_cols + 1)
    # Left outer edge
    if n_cols >= 2:
        first_w = max(col_bounds[0][1] - col_bounds[0][0], (u_centers[1] - u_centers[0]) * 0.6)
        edges[0] = max(0.0, min(col_bounds[0][0], u_centers[0] - first_w * 0.55) - 6.0)
    else:
        edges[0] = max(0.0, col_bounds[0][0] - 10.0)

    for i in range(n_cols - 1):
        r_left = rect_headers[i]["role"]
        r_right = rect_headers[i + 1]["role"]
        # Wide column next to narrow typed column: hug the narrow column's actual data edge!
        if r_left in ("studentId", "birthDate", "ordinal") and r_right in ("studentName", "score:regular:1"):
            edge = col_bounds[i][1] + 2.0
            if edge >= u_centers[i + 1]:
                edge = (u_centers[i] + u_centers[i + 1]) / 2.0
        elif r_left == "studentName" and r_right == "score:regular:1":
            edge = col_bounds[i][1] + 4.0
            if edge >= u_centers[i + 1]:
                edge = (u_centers[i] + u_centers[i + 1]) / 2.0
        elif r_left in ("studentName", "score:regular:1") and r_right in ("birthDate", "score:midterm", "score:endterm", "score:average"):
            if r_right == "birthDate":
                edge = col_bounds[i + 1][0] - 2.0
            else:
                # Narrow score column right of wide ĐĐGtx: use narrow column's right-neighbor spacing
                narrow_w = (u_centers[i + 2] - u_centers[i + 1]) if (i + 2 < n_cols) else max(60.0, (col_bounds[i + 1][1] - col_bounds[i + 1][0]) * 1.6)
                edge = u_centers[i + 1] - narrow_w * 0.5
            if edge <= u_centers[i]:
                edge = (u_centers[i] + u_centers[i + 1]) / 2.0
        else:
            edge = (u_centers[i] + u_centers[i + 1]) / 2.0
        edges[i + 1] = max(edges[i] + 14.0, edge)

    # Right outer edge
    if n_cols >= 2:
        last_w = max(col_bounds[-1][1] - col_bounds[-1][0], u_centers[-1] - edges[-2])
        edges[-1] = min(float(out_w - 1), max(col_bounds[-1][1] + 8.0, u_centers[-1] + last_w * 0.55))
    else:
        edges[-1] = min(float(out_w - 1), col_bounds[-1][1] + 10.0)

    # Snap column edges (especially around ĐĐGtx, ĐĐGgk, ĐĐGck) to actual vertical table gridlines on flat_img!
    # This fixes cases where studentName text is much narrower than its printed column box (preventing ĐĐGtx 1..4 shift).
    y_grid_top = max(0, int(round(v_header_bot + 4)))
    y_grid_bot = min(out_h, int(round(footer_v_cut if footer_v_cut is not None else out_h - 4)))
    full_v_proj = None
    full_grid_h = max(1, y_grid_bot - y_grid_top)
    if full_grid_h >= 60 and out_w >= 200:
        band_full = cv2.cvtColor(flat_img[y_grid_top:y_grid_bot, :], cv2.COLOR_BGR2GRAY)
        v_mask_full = cv2.adaptiveThreshold(
            band_full, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 3,
        )
        v_kern_full = max(24, min(110, full_grid_h // 5))
        v_lines_full = cv2.morphologyEx(
            v_mask_full, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, v_kern_full)),
        )
        full_v_proj = np.count_nonzero(v_lines_full, axis=0)

    def _snap_v_line(x_lo, x_hi, min_frac=0.28, prefer="strongest"):
        if full_v_proj is None:
            return None
        lo = max(0, int(round(x_lo)))
        hi = min(len(full_v_proj), int(round(x_hi)) + 1)
        if hi <= lo + 2:
            return None
        seg = full_v_proj[lo:hi]
        thresh = full_grid_h * min_frac
        if seg.max() < thresh:
            return None
        if prefer == "rightmost":
            idxs = np.flatnonzero(seg >= max(thresh, seg.max() * 0.65))
            return float(lo + int(idxs[-1])) if len(idxs) else None
        if prefer == "leftmost":
            idxs = np.flatnonzero(seg >= max(thresh, seg.max() * 0.65))
            return float(lo + int(idxs[0])) if len(idxs) else None
        return float(lo + int(np.argmax(seg)))

    # Snap outer borders of score columns (ĐĐGtx left/right, ĐĐGgk right, ĐĐGck right) to exact vertical gridlines
    if full_v_proj is not None:
        for i in range(n_cols - 1):
            r_l = rect_headers[i]["role"]
            r_r = rect_headers[i + 1]["role"]
            if r_l == "studentName" and r_r == "score:regular:1":
                # Search from end of name text toward ĐĐGtx center for the real vertical divider!
                snapped = _snap_v_line(
                    max(edges[i] + 40.0, col_bounds[i][1] - 10.0),
                    min(u_centers[i + 1] - 20.0, edges[i + 1] + (u_centers[i + 1] - edges[i + 1]) * 0.65),
                    min_frac=0.32,
                    prefer="leftmost",
                )
                if snapped is not None and snapped > edges[i] + 40.0:
                    edges[i + 1] = snapped
            elif r_r in ("score:midterm", "score:endterm", "score:average", "note") or r_l.startswith("score:"):
                tol = max(14.0, min(42.0, (edges[i + 2] - edges[i]) * 0.14 if i + 2 <= n_cols else 30.0))
                snapped = _snap_v_line(edges[i + 1] - tol, edges[i + 1] + tol, min_frac=0.28, prefer="strongest")
                if snapped is not None and snapped > edges[i] + 14.0:
                    edges[i + 1] = snapped
        # Also snap the RIGHT outer edge of the last column if it is a narrow score column (e.g. ĐĐGck before Nhận xét!)
        if n_cols >= 2 and rect_headers[-1]["role"] in ("score:endterm", "score:midterm", "score:average"):
            prev_w = edges[-2] - edges[-3] if n_cols >= 3 else (edges[-1] - edges[-2])
            est_right = edges[-2] + max(45.0, min(140.0, prev_w))
            snapped_last = _snap_v_line(
                max(edges[-2] + 28.0, est_right - 36.0),
                min(float(out_w - 1), est_right + 36.0),
                min_frac=0.28,
                prefer="strongest",
            )
            if snapped_last is not None:
                edges[-1] = snapped_last

    # Expand a single wide merged "ĐĐGtx" column (4 faint sub-columns in Vietnamese THCS/THPT gradebooks)
    # into 4 individual score columns (ĐĐGtx 1..4) so each sub-column maps 1-to-1 with Excel!
    reg1_idx = next((i for i, c in enumerate(rect_headers) if c["role"] == "score:regular:1"), -1)
    has_reg2 = any(c["role"] == "score:regular:2" for c in rect_headers)
    if reg1_idx >= 0 and not has_reg2:
        tx_left, tx_right = edges[reg1_idx], edges[reg1_idx + 1]
        tx_w = tx_right - tx_left
        narrow_widths = [
            edges[k + 1] - edges[k]
            for k, c in enumerate(rect_headers)
            if c["role"] in ("score:midterm", "score:endterm", "score:average")
        ]
        ref_narrow = float(np.median(narrow_widths)) if narrow_widths else (out_w * 0.065)
        if tx_w >= max(out_w * 0.14, ref_narrow * 2.1):
            sub_splits = [tx_left + tx_w * frac for frac in (0.25, 0.50, 0.75)]
            if full_v_proj is not None and tx_w >= 80:
                snapped = []
                for frac in (0.25, 0.50, 0.75):
                    ideal = tx_left + tx_w * frac
                    tol = max(6.0, tx_w * 0.06)
                    hit = _snap_v_line(ideal - tol, ideal + tol, min_frac=0.22, prefer="strongest")
                    snapped.append(hit if hit is not None else ideal)
                if snapped[0] < snapped[1] - 12 and snapped[1] < snapped[2] - 12:
                    sub_splits = snapped
            base_hdr = rect_headers[reg1_idx]
            new_hdrs = [
                {**base_hdr, "role": f"score:regular:{n}", "raw": f"ĐĐGtx {n}"}
                for n in range(1, 5)
            ]
            rect_headers = rect_headers[:reg1_idx] + new_hdrs + rect_headers[reg1_idx + 1:]
            edges = edges[:reg1_idx + 1] + sub_splits + edges[reg1_idx + 1:]
            n_cols = len(rect_headers)

    # Step 5: Row clustering in rectified space
    def _col_of(u):
        for idx in range(n_cols):
            if edges[idx] <= u <= edges[idx + 1]:
                return idx
        return -1

    in_table_boxes = [b for b in data_boxes if _col_of(b["u"]) >= 0]

    # Estimate typical row height and pick the single cleanest primary anchor rail
    anchor_col_roles = ("studentId", "birthDate", "studentName", "ordinal")
    col_rails = {}
    for role in anchor_col_roles:
        c_idx = next((i for i, c in enumerate(rect_headers) if c["role"] == role), -1)
        if c_idx < 0:
            continue
        col_boxes = sorted((b for b in in_table_boxes if _col_of(b["u"]) == c_idx), key=lambda b: b["v"])
        if role == "studentId":
            typed = [b for b in col_boxes if _is_student_id_text(b["text"])]
            if len(typed) >= 2:
                col_boxes = typed
        elif role == "birthDate":
            typed = [b for b in col_boxes if _is_date_text(b["text"])]
            if len(typed) >= 2:
                col_boxes = typed
        if col_boxes:
            col_rails[role] = (c_idx, col_boxes)

    best_rail_boxes = []
    best_rail_c_idx = 0
    if col_rails:
        max_len = max(len(v[1]) for v in col_rails.values())
        # Prefer studentId whenever it covers >= 70% of rows; else pick longest rail
        if "studentId" in col_rails and len(col_rails["studentId"][1]) >= max_len * 0.70:
            best_rail_c_idx, best_rail_boxes = col_rails["studentId"]
        else:
            best_rail_c_idx, best_rail_boxes = max(col_rails.values(), key=lambda v: len(v[1]))
    u_anchor = (edges[best_rail_c_idx] + edges[best_rail_c_idx + 1]) / 2.0 if best_rail_c_idx < n_cols else float(edges[0])

    # Measure TRUE printed horizontal gridline slope_h(v) across flat_img using HoughLinesP!
    # This eliminates vertical row drift on tilted/perspective/curved photos (e.g. row 33 drifting into row 34).
    h_lines_mask = None
    h_slope_a, h_slope_b = 0.0, 0.0
    table_x0 = max(0, int(round(edges[0])))
    table_x1 = min(out_w, int(round(edges[-1])))
    table_y0 = max(0, int(round(v_header_bot)))
    table_y1 = min(out_h, int(round(footer_v_cut if footer_v_cut is not None else out_h - 2)))
    if table_x1 - table_x0 >= 200 and table_y1 - table_y0 >= 80:
        t_gray = cv2.cvtColor(flat_img[table_y0:table_y1, table_x0:table_x1], cv2.COLOR_BGR2GRAY)
        t_bin = cv2.adaptiveThreshold(
            t_gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 4,
        )
        # Bridge dotted horizontal lines (".......") for HoughLinesP angle measurement,
        # while keeping a clean thin-line-only mask for local top/bottom snapping (so it never snaps onto handwritten digits!).
        v_strip = cv2.morphologyEx(
            t_bin, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, 18)),
        )
        t_no_v = cv2.subtract(t_bin, v_strip)
        h_bridged = cv2.morphologyEx(
            t_no_v, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (9, 2)),
        )
        h_clean = cv2.morphologyEx(
            h_bridged, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(28, (table_x1 - table_x0) // 28), 1)),
        )
        h_lines_mask = np.zeros((out_h, out_w), dtype=np.uint8)
        h_lines_mask[table_y0:table_y1, table_x0:table_x1] = h_clean
        min_len = max(140, int((table_x1 - table_x0) * 0.20))
        segs = cv2.HoughLinesP(
            h_bridged, 1, np.pi / 720.0, threshold=max(70, min_len // 2),
            minLineLength=min_len, maxLineGap=24,
        )
        samples = []
        if segs is not None:
            for seg in segs[:, 0, :]:
                x1s, y1s, x2s, y2s = int(seg[0]), int(seg[1]), int(seg[2]), int(seg[3])
                dx = x2s - x1s
                if dx < 0:
                    x1s, y1s, x2s, y2s = x2s, y2s, x1s, y1s
                    dx = -dx
                if dx < min_len * 0.7:
                    continue
                sl = (y2s - y1s) / float(dx)
                if abs(sl) <= 0.10:
                    vmid = table_y0 + (y1s + y2s) / 2.0
                    samples.append((vmid, sl, float(dx)))
        if len(samples) >= 4:
            # Robust two-pass fit: reject outlier slopes before linear polyfit slope_h(v) = a*v + b
            vs_s = np.array([s[0] for s in samples], dtype="float64")
            sls_s = np.array([s[1] for s in samples], dtype="float64")
            ws_s = np.array([s[2] for s in samples], dtype="float64")
            med_sl = float(np.median(sls_s))
            inlier = np.abs(sls_s - med_sl) <= 0.035
            if np.count_nonzero(inlier) >= 4:
                vs_i, sls_i, ws_i = vs_s[inlier], sls_s[inlier], ws_s[inlier]
                if vs_i.max() - vs_i.min() > 160.0:
                    a1, b1 = np.polyfit(vs_i, sls_i, 1, w=ws_i)
                    resid = np.abs(sls_i - (a1 * vs_i + b1))
                    in2 = resid <= 0.012
                    if np.count_nonzero(in2) >= 4 and (vs_i[in2].max() - vs_i[in2].min() > 120.0):
                        a2, b2 = np.polyfit(vs_i[in2], sls_i[in2], 1, w=ws_i[in2])
                        h_slope_a, h_slope_b = float(a2), float(b2)
                    else:
                        h_slope_a, h_slope_b = float(a1), float(b1)
                else:
                    h_slope_a, h_slope_b = 0.0, float(np.average(sls_i, weights=ws_i))

    def _row_dv_at(u_pos, v_pos):
        sl = float(np.clip(h_slope_a * v_pos + h_slope_b, -0.09, 0.09))
        return sl * (u_pos - u_anchor)

    rail_vs = [b["v"] for b in best_rail_boxes]
    if len(rail_vs) >= 3:
        diffs = [d for d in np.diff(rail_vs) if d > 10.0]
        row_h = float(np.median(diffs)) if diffs else max(26.0, hdr_rect_h * 1.15)
    else:
        box_hs = [b["vh"] for b in in_table_boxes] or [hdr_rect_h]
        row_h = max(26.0, float(np.median(box_hs)) * 1.55)
    row_h = float(np.clip(row_h, 18.0, 140.0))

    # Seed rows cleanly from the primary single rail (prevents left/right curvature from splitting rows!)
    seed_boxes = best_rail_boxes if best_rail_boxes else list(in_table_boxes)
    seed_boxes = sorted(seed_boxes, key=lambda b: b["v"])
    clusters = []
    for b in seed_boxes:
        if clusters and abs(b["v"] - clusters[-1]["v"]) <= row_h * 0.50:
            clusters[-1]["items"].append(b)
            clusters[-1]["v"] = float(np.median([it["v"] for it in clusters[-1]["items"]]))
        else:
            clusters.append({"v": b["v"], "items": [b]})

    # Filter out isolated page numbers sitting far below the table
    row_vs = []
    for cl in clusters:
        if row_vs and cl["v"] - row_vs[-1] > row_h * 2.6:
            if len(cl["items"]) == 1 and _is_small_int(cl["items"][0]["text"]):
                continue
        row_vs.append(cl["v"])

    # Compute smooth per-column vertical bow correction dv_col(v) relative to seed row_vs
    col_dv_fn = {}
    if len(row_vs) >= 3:
        for c_idx in range(n_cols):
            pairs = []
            for b in in_table_boxes:
                if _col_of(b["u"]) != c_idx:
                    continue
                nearest = min(row_vs, key=lambda rv: abs(b["v"] - rv))
                diff = b["v"] - nearest
                if abs(diff) <= row_h * 0.45:
                    pairs.append((nearest, diff))
            if len(pairs) >= 4:
                p_vs = np.array([p[0] for p in pairs], dtype="float64")
                p_ds = np.array([p[1] for p in pairs], dtype="float64")
                if p_vs.max() - p_vs.min() > row_h * 3:
                    a_d, b_d = np.polyfit(p_vs, p_ds, 1)
                    col_dv_fn[c_idx] = (float(a_d), float(b_d))
                else:
                    col_dv_fn[c_idx] = (0.0, float(np.median(p_ds)))

    def _aligned_v(b, c_idx):
        # Always undo printed horizontal gridline tilt first, then residual fine bow if any
        v_un = b["v"] - _row_dv_at(b["u"], b["v"])
        if h_lines_mask is not None and (abs(h_slope_a) > 1e-7 or abs(h_slope_b) > 1e-4):
            return v_un
        if c_idx in col_dv_fn:
            a_d, b_d = col_dv_fn[c_idx]
            return b["v"] - (a_d * b["v"] + b_d)
        return v_un

    # Recover any row missed by the primary rail (e.g. Row 1 whose ID was clipped!) using secondary anchor rails
    if row_vs and not used_blurry_rescue:
        for sec_role in ("studentId", "studentName", "birthDate"):
            if sec_role not in col_rails:
                continue
            sec_c_idx, sec_boxes = col_rails[sec_role]
            for b in sec_boxes:
                av = _aligned_v(b, sec_c_idx)
                nearest = min(row_vs, key=lambda rv: abs(av - rv))
                if abs(av - nearest) > row_h * 0.65:
                    # Only insert if it sits cleanly at top/bottom/gap (not far below footer)
                    if av < row_vs[0] and (row_vs[0] - av) <= row_h * 1.65:
                        row_vs.append(av)
                        row_vs.sort()
                    elif av > row_vs[-1] and (av - row_vs[-1]) <= row_h * 1.65:
                        row_vs.append(av)
                        row_vs.sort()
                    elif row_vs[0] < av < row_vs[-1]:
                        row_vs.append(av)
                        row_vs.sort()

    # If blurry short-table rescue has footer_v_cut and fewer rows than expected height, subdivide evenly
    if used_blurry_rescue and footer_v_cut is not None and footer_v_cut - v_header_bot >= row_h * 1.8:
        n_est = max(1, min(10, round((footer_v_cut - v_header_bot) / max(32.0, row_h))))
        if len(row_vs) < n_est:
            step = (footer_v_cut - v_header_bot) / n_est
            row_vs = [v_header_bot + step * (k + 0.5) for k in range(n_est)]
            row_h = step
    else:
        # Insert 1-row gaps where a row had no full-page box detected (e.g. faint/blurry row)
        filled = []
        for v in row_vs:
            if filled:
                gap = v - filled[-1]
                if 1.68 * row_h <= gap <= 2.38 * row_h:
                    mid = (filled[-1] + v) / 2.0
                    y0_m = max(0, int(round(mid - row_h * 0.42)))
                    y1_m = min(out_h, int(round(mid + row_h * 0.42)))
                    x0_m = max(0, int(round(edges[0])))
                    x1_m = min(out_w, int(round(edges[-1])))
                    if _cell_has_ink(flat_img[y0_m:y1_m, x0_m:x1_m]):
                        filled.append(mid)
            filled.append(v)
        row_vs = filled

    if not row_vs:
        return {
            "columns": [{"role": c["role"], "label": _canonical_label(c["role"], c["raw"])} for c in rect_headers],
            "rows": [],
            "warnings": ["Đã nhận dạng cột nhưng chưa tìm thấy hàng có nội dung."],
        }

    # Step 6: Build cell matrix, lock each cell to its true horizontal gridlines, map polygons back
    row_bands = []
    for i, vc in enumerate(row_vs):
        top = (row_vs[i - 1] + vc) / 2.0 if i > 0 else max(v_header_bot + 1.0, vc - row_h * 0.5)
        bot = (vc + row_vs[i + 1]) / 2.0 if i + 1 < len(row_vs) else vc + row_h * 0.5
        if footer_v_cut is not None:
            bot = min(bot, footer_v_cut)
        top = max(0.0, min(top, vc - 6.0))
        bot = min(float(out_h - 1), max(bot, vc + 6.0))
        row_bands.append((top, bot))

    def _snap_h_line_in_col(y_est, x_l, x_r, tol_px):
        if h_lines_mask is None:
            return y_est
        xl = max(0, int(round(x_l + 3)))
        xr = min(out_w, int(round(x_r - 3)))
        if xr <= xl + 8:
            return y_est
        lo = max(0, int(round(y_est - tol_px)))
        hi = min(out_h, int(round(y_est + tol_px)) + 1)
        if hi <= lo + 1:
            return y_est
        proj = np.count_nonzero(h_lines_mask[lo:hi, xl:xr], axis=1)
        col_w = xr - xl
        if proj.max() >= max(8, col_w * 0.30):
            return float(lo + int(np.argmax(proj)))
        return y_est

    # Map every in-table box to its nearest (row, col) using horizontal gridline tilt correction
    cell_tokens = {}
    for b in in_table_boxes:
        c_idx = _col_of(b["u"])
        if c_idx < 0:
            continue
        av = _aligned_v(b, c_idx)
        r_idx = min(range(len(row_vs)), key=lambda r: abs(av - row_vs[r]))
        if abs(av - row_vs[r_idx]) <= row_h * 0.52:
            cell_tokens.setdefault((r_idx, c_idx), []).append(b)

    skip_score_crops = bool(payload.get("skipScoreRefinement"))
    rows = []
    row_positions = []
    for r_idx, (top, bot) in enumerate(row_bands):
        v_mid_anchor = (top + bot) / 2.0
        row_cells = []
        for c_idx, col in enumerate(rect_headers):
            left, right = edges[c_idx], edges[c_idx + 1]
            u_mid = (left + right) / 2.0
            dv_left = _row_dv_at(left, v_mid_anchor)
            dv_right = _row_dv_at(right, v_mid_anchor)
            dv_mid = (dv_left + dv_right) / 2.0
            top_c = float(np.clip(top + dv_mid, 0.0, out_h - 4.0))
            bot_c = float(np.clip(bot + dv_mid, top_c + 6.0, out_h - 1.0))
            # Snap top/bottom tightly to local printed horizontal gridlines inside this column!
            snap_tol = max(4.0, min(14.0, row_h * 0.24))
            top_s = _snap_h_line_in_col(top_c, left, right, snap_tol)
            bot_s = _snap_h_line_in_col(bot_c, left, right, snap_tol)
            if bot_s - top_s >= max(10.0, row_h * 0.55):
                top_c, bot_c = top_s, bot_s
            role = col["role"]
            toks = sorted(cell_tokens.get((r_idx, c_idx), []), key=lambda b: b["u"])
            raw = " ".join(t["text"] for t in toks).strip()
            conf = min((t["conf"] for t in toks), default=0.0)
            blank = not raw

            # Crop from flat rectified table if missed, low-confidence ID, or verify score ink
            is_score = role.startswith("score:")
            x0i = max(0, int(round(left + 2)))
            x1i = min(out_w, int(round(right - 2)))
            y0i = max(0, int(round(top_c + 2)))
            y1i = min(out_h, int(round(bot_c - 2)))
            crop = flat_img[y0i:y1i, x0i:x1i] if (x1i > x0i + 4 and y1i > y0i + 4) else None

            if is_score:
                has_ink = _cell_has_ink(crop, min_pixels=18, is_score=True)
                if not has_ink:
                    # Reject stray gridline/border hallucination on blank score cells!
                    raw, conf, blank = "", 0.0, True
                elif not raw and not skip_score_crops:
                    read_crop = crop
                    if read_crop.shape[0] < 38:
                        read_crop = cv2.resize(read_crop, None, fx=2.2, fy=2.2, interpolation=cv2.INTER_CUBIC)
                    c_raw, c_conf = recognize(read_crop, numeric=True)
                    c_raw = c_raw.strip()
                    if c_raw:
                        raw, conf, blank = c_raw, float(c_conf), False
                    else:
                        blank = False
            else:
                need_crop_read = (
                    not raw
                    or (role == "studentId" and (conf < 0.90 or not _is_student_id_text(raw)))
                )
                if need_crop_read:
                    has_ink = _cell_has_ink(crop, min_pixels=14, is_score=False)
                    if has_ink:
                        read_crop = crop
                        if read_crop.shape[0] < 38:
                            read_crop = cv2.resize(read_crop, None, fx=2.2, fy=2.2, interpolation=cv2.INTER_CUBIC)
                        c_raw, c_conf = recognize(read_crop, numeric=False)
                        c_raw = c_raw.strip()
                        if not raw and c_raw:
                            raw, conf, blank = c_raw, float(c_conf), False
                        elif role == "studentId" and _is_student_id_text(c_raw) and (not _is_student_id_text(raw) or c_conf > conf):
                            raw, conf, blank = c_raw, float(c_conf), False
                        elif not raw:
                            blank = False
                    elif not raw:
                        blank = True

            # Clean stray leading/trailing punctuation on numeric IDs (e.g. "−48944492" -> "48944492")
            if role == "studentId" and raw:
                stripped = re.sub(r"^[^0-9A-Za-z]+|[^0-9A-Za-z]+$", "", raw)
                if stripped:
                    raw = stripped
            elif role == "ordinal" and raw:
                m_ord = re.search(r"\b([0-9]{1,3})\b", raw)
                if m_ord and len(raw) <= 5:
                    raw = m_ord.group(1)

            # Project cell polygon (following true slanted horizontal row line) back to original image coords
            d_l = dv_left - dv_mid
            d_r = dv_right - dv_mid
            corners_rect = np.array([
                [left, top_c + d_l],
                [right, top_c + d_r],
                [right, bot_c + d_r],
                [left, bot_c + d_l],
            ], dtype="float32")
            corners_orig = _project_pts(corners_rect, H_inv)
            poly = np.clip(corners_orig / np.array([orig_w, orig_h], dtype="float32"), 0.0, 1.0).tolist()
            row_cells.append({
                "raw": raw,
                "confidence": float(conf),
                "blank": bool(blank),
                "polygon": poly,
            })

        # Keep row only if it has at least one meaningful non-empty value
        if any(cell["raw"] for cell in row_cells):
            rows.append(row_cells)
            row_positions.append(r_idx)

    columns_out = [
        {"role": c["role"], "label": _canonical_label(c["role"], c["raw"])}
        for c in rect_headers
    ]
    return {
        "columns": columns_out,
        "rows": rows,
        "rowPositions": row_positions,
        "rowCount": len(row_bands),
        "warnings": (
            ["Đã tự động cân bằng góc nghiêng và phối cảnh ảnh để nhận diện bảng điểm."]
            if rows
            else ["Đã nhận dạng cột nhưng chưa tìm thấy hàng có nội dung."]
        ),
    }
