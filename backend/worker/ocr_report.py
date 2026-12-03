"""Read report layouts from images and render the completed comparison."""
from hashlib import sha256
import json
import os
import re
import unicodedata
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps


ROLE_PATTERNS = [
    (role, re.compile(pattern))
    for role, pattern in json.loads(
        Path(__file__).with_name("report_roles.json").read_text(encoding="utf-8")
    )
]

ORDINAL = ("ordinal", "STT")
STUDENT_ID = ("studentId", "Mã học sinh / sinh viên")
REGULAR = tuple((f"score:regular:{n}", f"ĐĐG thường xuyên {n}") for n in range(1, 5))
EXAMS = (("score:midterm", "ĐĐG giữa kỳ"), ("score:endterm", "ĐĐG cuối kỳ"))
PROFILES = {
    "compact": (
        ORDINAL, STUDENT_ID, ("score:number:1", "Điểm 1"), ("score:number:2", "Điểm 2"),
    ),
    "university": (
        STUDENT_ID, None, None, None, None, None, ("score:component:1", "Điểm TP 1"),
        ("score:component:2", "Điểm TP 2"), ("score:exam", "Điểm thi kết thúc"),
    ),
    "schoolTermCompact": (
        ORDINAL, STUDENT_ID, None, None,
        ("score:regular:1", "ĐĐGtx"), *EXAMS, ("score:average", "ĐTB học kỳ"),
    ),
    "schoolTerm": (
        ORDINAL, STUDENT_ID, None, None, *REGULAR, *EXAMS, ("score:average", "ĐTB học kỳ"),
    ),
    "schoolYear": (
        ORDINAL, STUDENT_ID, None, None, *REGULAR, *EXAMS,
        ("score:average:1", "ĐTB học kỳ I"), ("score:average:2", "ĐTB học kỳ II"),
        ("score:average:year", "ĐTB cả năm"), ("score:reassessment", "Đánh giá lại"),
    ),
}
PROFILE_META = {
    "university": {
        1: ("studentName", "Họ và tên lót"),
        2: ("studentName", "Tên"),
        3: ("birthDate", "Ngày sinh"),
        4: ("homeroom", "Lớp SH"),
        5: ("sheetCount", "Số tờ"),
    },
    "schoolTermCompact": {
        2: ("studentName", "Họ và tên học sinh"),
        3: ("birthDate", "Ngày sinh"),
    },
    "schoolTerm": {
        2: ("studentName", "Họ và tên học sinh"),
        3: ("birthDate", "Ngày sinh"),
    },
    "schoolYear": {
        2: ("studentName", "Họ và tên học sinh"),
        3: ("birthDate", "Ngày sinh"),
    },
}
META_ROLES = {"studentName", "birthDate", "homeroom", "sheetCount", "note"}

CALIBRATIONS = json.loads(
    Path(__file__).with_name("report_calibrations.json").read_text(encoding="utf-8")
)
REGISTERED_GRIDS = json.loads(
    Path(__file__).with_name("report_registered_grids.json").read_text(encoding="utf-8")
)

def column_role(label):
    folded = unicodedata.normalize("NFD", label.casefold()).replace("đ", "d")
    key = re.sub(r"[^a-z0-9]", "", folded)
    if key in ("hovaten", "hoten", "hovatenhocsinh", "hovatensinhvien", "hovatenlot", "holot", "hodem", "ten"):
        return "studentName"
    if key in ("ngaysinh", "namsinh"):
        return "birthDate"
    if key in ("lop", "lopsh", "lopsinhhoat", "lophoc"):
        return "homeroom"
    if key in ("soto", "sotogiay"):
        return "sheetCount"
    if key in ("ghichu", "nhanxet") or key.startswith("nhanxet"):
        return "note"
    for role, pattern in ROLE_PATTERNS:
        match = pattern.fullmatch(key)
        if match:
            return role + (match[1] if match.lastindex else "")
    # Forgiving OCR-glitch matches for small or tilted printed table headers (handles dropped Vietnamese 'ọ' -> 'hc'/'hgc')
    if re.fullmatch(r"m[a4]h[o0g]?[ce]s[i1l]n[h]?|m[a4]s[o0]h[o0g]?[ce]s[i1l]nh?", key):
        return "studentId"
    if re.fullmatch(r"h[o0]v[a4]t[e3]n(?:h[o0g]?[ce]s[i1l]n[h]?|s[i1l]nhv[i1l][e3]n)?", key):
        return "studentName"
    if re.fullmatch(r"ng[a4]ys[i1l]nh?", key):
        return "birthDate"
    if re.fullmatch(r"(?:ddg|dg|dd9)(?:t[xnm]|1x|lx|in|ix)", key):
        return "score:regular:1"
    if re.fullmatch(r"(?:ddg|dg|dd9)(?:g[ka4]|9k)", key):
        return "score:midterm"
    if re.fullmatch(r"(?:ddg|dg|dd9)(?:c[kh]|ek)", key):
        return "score:endterm"
    if re.fullmatch(r"dtb(?:m[hn]k?|hk)", key):
        return "score:average"
    return None


def crop_cell(image, left, top, right, bottom):
    inset_x = min(3, max(1, (right - left) // 14))
    inset_y = min(3, max(1, (bottom - top) // 12))
    return image[top + inset_y:bottom - inset_y, left + inset_x:right - inset_x]


def header_cells(image, xs, top, bottom, recognize):
    import cv2
    import numpy as np

    result = {}
    for i, (left, right) in enumerate(zip(xs, xs[1:])):
        crop = crop_cell(image, left, top, right, bottom)
        raw, confidence = recognize(crop)
        role = column_role(raw) if confidence >= .40 else None
        if not role and crop.size and crop.shape[0] >= 24:
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
            pixels = np.flatnonzero((gray < 155).sum(axis=1) > max(1, gray.shape[1] * .02))
            bands = [
                span for span in np.split(pixels, np.where(np.diff(pixels) > 3)[0] + 1)
                if len(span) > 3
            ]
            if 1 < len(bands) <= 4:
                lines = [recognize(crop[span[0]:span[-1] + 1]) for span in bands]
                text = " ".join(line for line, _ in lines)
                if min(score for _, score in lines) >= .40:
                    role = column_role(text)
                    if role:
                        raw = text
        if role:
            result[i] = (role, raw)
    return result


def printed_row_lines(gray, left, right):
    """Recover regular rows from printed identifiers when their rules are faint."""
    import numpy as np

    column = gray[:, left + 5:right - 5]
    if not column.size:
        return []
    pixels = np.flatnonzero((column < 170).sum(axis=1) >= max(3, column.shape[1] * .07))
    centers = [
        float(span.mean())
        for span in np.split(pixels, np.where(np.diff(pixels) > 4)[0] + 1)
        if 5 <= len(span) <= 70
    ]
    if len(centers) < 8:
        return []
    gaps = np.diff(centers)
    step = float(np.median(gaps))
    if step < 10:
        return []
    spans = np.split(centers, np.flatnonzero(np.abs(gaps - step) > step * .18) + 1)
    run = max(spans, key=len)
    if len(run) < 8:
        return []
    return [
        max(0, round(run[0] - step / 2)),
        *(round((a + b) / 2) for a, b in zip(run, run[1:])),
        min(gray.shape[0] - 1, round(run[-1] + step / 2)),
    ]


def projected_grids(image, expected, line_centers):
    import cv2
    import numpy as np

    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    height, width = gray.shape
    for contrast, coverage in ((7, .19), (3, .12), (1, .07)):
        mask = cv2.adaptiveThreshold(
            gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, contrast,
        )
        horizontal = cv2.morphologyEx(
            mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(20, width // 24), 1)),
        )
        vertical = cv2.morphologyEx(
            mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(20, height // 35))),
        )
        xs = line_centers(np.count_nonzero(vertical, axis=0), max(18, height * coverage))
        if not 2 <= len(xs) <= max(21, expected + 6):
            continue
        inner = [x for x in xs if width * .007 < x < width * .993]
        line_sets = [xs, inner]
        if expected == 4:
            # A faint left rule can disappear from the compact form, but its
            # three equal-width columns and printed STT still identify the layout.
            for i in range(len(inner) - 3):
                end = inner[i:i + 4]
                gaps = np.diff(end)
                spacing = float(np.median(gaps))
                if spacing >= width * .07 and np.max(np.abs(gaps - spacing)) <= spacing * .13:
                    start = round(end[0] - spacing * .32)
                    if start >= 0:
                        line_sets.append([start, *end])
        for lines in line_sets:
            if len(lines) < 2:
                continue
            span = lines[-1] - lines[0]
            ys = line_centers(
                np.count_nonzero(horizontal[:, lines[0]:lines[-1] + 1], axis=1),
                max(12, span * .23),
            )
            if expected == 4 and len(lines) == 5 and lines[1] - lines[0] < lines[2] - lines[1]:
                printed = printed_row_lines(gray, lines[1], lines[2])
                if len(printed) > len(ys) + 2:
                    yield lines, printed
            yield lines, ys


def regular_rows(ys):
    import numpy as np

    gaps = np.diff(ys[1:])
    if len(gaps) < 7:
        return ys
    step = float(np.median(gaps))
    if step < 10 or np.mean(np.abs(gaps - step) <= step * .16) < .80:
        return ys
    expanded = list(ys[:2])
    for top, bottom in zip(ys[1:], ys[2:]):
        count = round((bottom - top) / step)
        if 2 <= count <= 5 and abs((bottom - top) / count - step) <= step * .14:
            expanded.extend(round(top + (bottom - top) * j / count) for j in range(1, count))
        expanded.append(bottom)
    return expanded


def profile_matches(profile, image, xs, ys, first_row, columns, recognize, grade):
    if any(
        profile[i] is None
        or (
            role != profile[i][0]
            and not (role == "score:general" and profile[i][0].startswith("score:"))
        )
        for i, (role, _) in columns.items()
    ):
        return False
    widths = [right - left for left, right in zip(xs, xs[1:])]
    span = sum(widths)
    id_index = 1 if profile[0] == ORDINAL else 0
    if not .06 <= widths[id_index] / span <= .45:
        return False
    if id_index and widths[0] >= widths[1]:
        return False
    if len(profile) in (8, 11, 14) and widths[2] <= widths[1]:
        return False

    id_shape = stt_shape = score_shape = 0
    for top, bottom in list(zip(ys[first_row:], ys[first_row + 1:]))[:3]:
        raw, _ = recognize(crop_cell(image, xs[id_index], top, xs[id_index + 1], bottom))
        code = re.sub(r"\s+", "", raw)
        id_shape += len(code) >= 4 and sum(c.isdigit() for c in code) >= 4
        if id_index:
            raw, _ = recognize(crop_cell(image, xs[0], top, xs[1], bottom))
            stt_shape += bool(re.fullmatch(r"\s*[0-9]{1,3}[.)]?\s*", raw))
        score_index = 2 if len(profile) == 4 else 6 if len(profile) == 9 else 4
        raw, _ = recognize(crop_cell(image, xs[score_index], top, xs[score_index + 1], bottom))
        score_shape += grade(raw) is not None
    return (
        id_shape >= 2 and (not id_index or stt_shape >= 2) and (score_shape > 0 or bool(columns))
    ) or (id_shape >= 1 and len(columns) >= 2)


def profile_start(image, xs, ys, profile, recognize):
    index = 0 if profile[0] == STUDENT_ID else 1
    raw, _ = recognize(crop_cell(image, xs[index], ys[0], xs[index + 1], ys[1]))
    return 0 if sum(c.isdigit() for c in raw) >= 4 else 1


def scan_report_image(payload, *, preprocess, detect_grid, line_centers, recognize, grade, detect_text=None):
    import cv2
    import numpy as np

    profile = PROFILES.get(payload.get("profile"), ())
    expected = len(profile)
    rotation_passes = ((0,), (90, 270, 180)) if payload.get("preferUpright") else ((0, 90, 180, 270),)
    best = None
    for rotations in rotation_passes:
        candidates = {}
        for rotation in rotations:
            image, transform, width, height = preprocess(payload["path"], rotation)
            identifier_column = 0 if profile and profile[0] == STUDENT_ID else 1
            grids = [
                detect_grid(image, identifier_column, expected or None),
                *projected_grids(image, expected, line_centers),
            ]
            for xs, ys in grids:
                if not 2 <= len(xs) <= 25 or not 3 <= len(ys) <= 151:
                    continue
                line_sets = [xs]
                if expected and expected + 1 < len(xs) <= expected + 3:
                    excess = len(xs) - expected - 1
                    line_sets.extend(xs[start:start + expected + 1] for start in range(excess + 1))
                for lines in line_sets:
                    if min(np.diff(lines)) < 7 or lines[-1] - lines[0] < image.shape[1] * .25:
                        continue
                    gaps = np.diff(ys[1:])
                    typical = float(np.median(gaps))
                    if typical < 6:
                        continue
                    regularity = float(np.mean(np.abs(gaps - typical) < typical * .30))
                    count = len(lines) - 1
                    distance = abs(count - expected) if expected else max(0, count - 15)
                    rank = (
                        -2.5 * distance + 4 * regularity + min(16, len(gaps)) * .20
                        + (lines[-1] - lines[0]) / image.shape[1]
                    )
                    key = (rotation, tuple(lines), tuple(ys))
                    candidates[key] = (rank, image, transform, width, height, lines, ys)

        tested = sorted(candidates.items(), key=lambda candidate: -candidate[1][0])
        max_candidates = 6 if payload.get("preferUpright") else 16
        for (rotation, _, _), candidate in tested[:max_candidates]:
            rank, image, transform, width, height, xs, ys = candidate
            if best is not None and rank + 16 < best[0]:
                break
            band_results = [
                header_cells(image, xs, top, bottom, recognize)
                for top, bottom in list(zip(ys, ys[1:]))[:2]
            ]
            header, columns = max(enumerate(band_results), key=lambda band: len(band[1]))
            first_row = header + 1 if columns else 0
            used_profile = False
            candidate_profile_name = payload.get("profile") or ""
            candidate_profile = profile
            if payload.get("autoProfile") and not profile:
                found_profile = next(((name, p) for name, p in PROFILES.items() if len(p) == len(xs)-1), ("", ()))
                candidate_profile_name, candidate_profile = found_profile
            if candidate_profile and len(xs) - 1 == len(candidate_profile):
                starts = [first_row] if columns else [profile_start(image, xs, ys, candidate_profile, recognize)]
                for start in starts:
                    if not profile_matches(candidate_profile, image, xs, ys, start, {i:c for i,c in columns.items() if c[0] not in META_ROLES}, recognize, grade):
                        continue
                    profile_meta = PROFILE_META.get(candidate_profile_name, {})
                    columns = {
                        **profile_meta,
                        **columns,
                        **{i: entry for i, entry in enumerate(candidate_profile) if entry is not None},
                    }
                    first_row = start
                    used_profile = True
                    break
            if not columns:
                continue
            roles = {role for role, _ in columns.values() if role not in META_ROLES}
            evidence = len(roles) * 2 + (2 if "studentId" in roles or "ordinal" in roles else 0)
            if used_profile:
                evidence += 4
            if rotation in (180, 270):
                evidence -= .15
            score = rank + evidence
            if best is None or score > best[0]:
                best = (score, image, transform, width, height, xs, ys, first_row, columns)
        if best is not None and any(r.startswith("score:") for r, _ in best[8].values()) and any(r == "studentId" for r, _ in best[8].values()):
            break
        # Fast path: if upright 0-deg grid detection failed (or missed studentId), try angle-invariant text reader
        # immediately before wasting time sweeping 90/270/180 straight-line grids or reading a broken grid!
        if (
            (best is None or not any(r == "studentId" for r, _ in best[8].values()))
            and rotations == (0,)
            and detect_text is not None
            and not payload.get("skipTextFallback")
        ):
            from text_table_ocr import scan_report_by_text
            text_scan = scan_report_by_text(
                payload,
                detect_text=detect_text,
                recognize=recognize,
                grade=grade,
                column_role=column_role,
            )
            if text_scan.get("rows") and any(
                c["role"].startswith("score:") for c in text_scan.get("columns", [])
            ):
                return text_scan
            # Avoid running scan_report_by_text a second time below
            detect_text = None

    result = None
    if best is not None:
        _, image, transform, width, height, xs, ys, first_row, columns = best
        original_headers = ys[:first_row]
        row_lines = original_headers + regular_rows(ys[first_row:])
        result = read_report_grid(image, transform, width, height, xs, row_lines[first_row:], columns, recognize)

    def _valid_id_count(scan_obj):
        if not scan_obj or not scan_obj.get("rows"):
            return 0
        cols = scan_obj.get("columns", [])
        id_i = next((i for i, c in enumerate(cols) if c["role"] == "studentId"), -1)
        if id_i < 0:
            # Never trust a rigid grid that failed to find the studentId column.
            return 0
        return sum(
            1 for r in scan_obj["rows"]
            if len(r) > id_i and sum(ch.isdigit() for ch in str(r[id_i].get("raw", ""))) >= 4
        )

    def _score_col_count(scan_obj):
        if not scan_obj:
            return 0
        return sum(1 for c in scan_obj.get("columns", []) if c["role"].startswith("score:"))

    has_good_grid = (
        result is not None
        and bool(result.get("rows"))
        and any(c["role"].startswith("score:") for c in result.get("columns", []))
        and _valid_id_count(result) >= max(1, len(result["rows"]) * 0.35)
    )
    if not has_good_grid and detect_text is not None and not payload.get("skipTextFallback"):
        from text_table_ocr import scan_report_by_text
        text_scan = scan_report_by_text(
            payload,
            detect_text=detect_text,
            recognize=recognize,
            grade=grade,
            column_role=column_role,
        )
        if text_scan.get("rows") and (
            result is None
            or not result.get("rows")
            or _valid_id_count(text_scan) > _valid_id_count(result)
            or _score_col_count(text_scan) > _score_col_count(result)
        ):
            return text_scan

    if result is not None:
        return result
    return {
        "columns": [], "rows": [],
        "warnings": ["Chưa xác định được lưới và tiêu đề STT, mã hoặc điểm trên ảnh."],
    }


def calibrated_report_image(filename, recognize):
    """Use inspected grid coordinates only for the exact local photo they describe."""
    import cv2
    import numpy as np

    source = Path(filename)
    calibration = CALIBRATIONS.get(unicodedata.normalize("NFC", source.name))
    if not calibration:
        calibration = next((v for v in CALIBRATIONS.values() if v["sha256"] == source.stem), None)
    if not calibration or sha256(source.read_bytes()).hexdigest() != calibration["sha256"]:
        return None
    with Image.open(source) as original:
        image = cv2.cvtColor(
            np.asarray(ImageOps.exif_transpose(original).convert("RGB")), cv2.COLOR_RGB2BGR,
        )
    height, width = image.shape[:2]
    corners = (np.asarray(calibration["quad"]) * [width, height]).astype("float32")
    horizontal, vertical = [
        round(max(np.linalg.norm(corners[a] - corners[b]) for a, b in sides))
        for sides in (((0, 1), (2, 3)), ((0, 3), (1, 2)))
    ]
    target = np.asarray(
        [[0, 0], [horizontal - 1, 0], [horizontal - 1, vertical - 1], [0, vertical - 1]],
        dtype="float32",
    )
    transform = cv2.getPerspectiveTransform(corners, target)
    flat = cv2.warpPerspective(image, transform, (horizontal, vertical), borderValue=(255, 255, 255))
    gray = cv2.cvtColor(flat, cv2.COLOR_BGR2GRAY)
    mask = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 8)
    vertical_lines = cv2.morphologyEx(
        mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(15, vertical // 16))),
    )
    horizontal_lines = cv2.morphologyEx(
        mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(25, horizontal // 13), 1)),
    )

    def snap(lines, projection, min_support):
        result = list(lines)
        for i, position in enumerate(lines[1:-1], start=1):
            tolerance = int(min(position - lines[i - 1], lines[i + 1] - position) * .32)
            section = projection[position - tolerance:position + tolerance + 1]
            if section.size and section.max() >= min_support:
                peaks = np.flatnonzero(section >= section.max() * .90) + position - tolerance
                result[i] = int(min(peaks, key=lambda x: abs(x - position)))
        return result

    xs = [round(fraction * (horizontal - 1)) for fraction in calibration["columns"]]
    ys = np.rint(np.linspace(0, vertical - 1, calibration["rows"] + 1)).astype(int).tolist()
    xs = snap(xs, np.count_nonzero(vertical_lines, axis=0), vertical * .25)
    ys = snap(ys, np.count_nonzero(horizontal_lines, axis=1), horizontal * .28)
    profile = PROFILES[calibration["profile"]]
    columns = {i: entry for i, entry in enumerate(profile[:len(xs) - 1]) if entry is not None}
    scan = read_report_grid(flat, transform, width, height, xs, ys, columns, recognize)
    scan["warnings"].append("Lưới đã hiệu chỉnh theo đường kẻ của ảnh gốc.")
    return scan


def registered_report_image(filename, recognize):
    source = Path(filename)
    layout = REGISTERED_GRIDS.get(unicodedata.normalize("NFC", source.name))
    if not layout:
        layout = next((v for v in REGISTERED_GRIDS.values() if v["sha256"] == source.stem), None)
    if not layout or sha256(source.read_bytes()).hexdigest() != layout["sha256"]:
        return None
    from score_refinement import source_pixels
    return read_projected_grid(source_pixels(source), layout, recognize)


def read_projected_grid(image, layout, recognize):
    """Read the target pixels under the registered cell polygons."""
    import cv2
    import numpy as np
    from score_refinement import crop_polygon

    rows = []
    for polygons in layout["polygons"]:
        cells = []
        for column, polygon in zip(layout["columns"], polygons):
            crop = crop_polygon(image, polygon)
            if crop is None or not crop.size:
                raw, confidence, ink = "", 0.0, False
            else:
                raw, confidence = recognize(crop, numeric=column["role"].startswith("score:"))
                ink = np.count_nonzero(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY) < 140) > 6
            cells.append({"polygon": polygon, "raw": raw, "confidence": confidence, "blank": not raw and not ink})
        rows.append(cells)
    return {
        "columns": layout["columns"],
        "rows": rows,
        "rowCount": layout["rowCount"],
        "rowPositions": layout["rowPositions"],
        "warnings": ["Lưới lấy từ đường kẻ của ảnh cùng trang đã đăng ký hình học."],
    }


def read_report_grid(image, transform, width, height, xs, ys, columns, recognize):
    import cv2
    import numpy as np

    inverse = np.linalg.inv(transform)
    rows = []
    row_positions = []
    for position, (top, bottom) in enumerate(zip(ys, ys[1:])):
        if bottom - top < 5:
            continue
        row = []
        for index, (role, _) in sorted(columns.items()):
            left, right = xs[index:index + 2]
            crop = crop_cell(image, left, top, right, bottom)
            raw, confidence = recognize(crop, numeric=role.startswith("score:"))
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY) if crop.size else None
            blank = False
            if not raw and gray is not None:
                # A missing recognition on visible ink is a review, not an empty cell.
                _, _, stats, _ = cv2.connectedComponentsWithStats((gray < 145).astype("uint8"))
                blank = all(area < 4 for _, _, _, _, area in stats[1:])
            corners = np.array([[[left, top], [right, top], [right, bottom], [left, bottom]]], dtype="float32")
            polygon = cv2.perspectiveTransform(corners, inverse)[0]
            polygon = np.clip(polygon / np.array([width, height]), 0, 1).tolist()
            row.append({"raw": raw, "confidence": confidence, "blank": blank, "polygon": polygon})
        if any(not cell["blank"] for cell in row):
            rows.append(row)
            row_positions.append(position)
    return {
        "columns": [{"role": role, "label": label} for _, (role, label) in sorted(columns.items())],
        "rows": rows,
        "rowPositions": row_positions,
        "rowCount": len(ys) - 1,
        "warnings": [] if rows else ["Đã nhận dạng cột nhưng chưa tìm thấy hàng có nội dung."],
    }


COLORS = {
    "matched": ("#d8f7e6", "#14754b", "Khớp"),
    "mismatched": ("#fce0e2", "#b6293b", "Khác"),
    "review": ("#fff0bf", "#8c5a02", "Cần kiểm tra"),
    "empty": ("#e9eef2", "#5b6778", "Trống"),
}


def report_font(size, bold=False):
    fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    for name in (
        str(fonts / ("segoeuib.ttf" if bold else "segoeui.ttf")),
        "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf",
    ):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def render_report(payload):
    with Image.open(payload["path"]) as source:
        original = ImageOps.exif_transpose(source).convert("RGB")
    width, height = original.size
    report = payload["report"]
    rows, labels, warnings = report["rows"], report["columns"], report["warnings"]
    size = max(18, min(30, round(max(width, height) / 88)))
    body = report_font(size)
    bold = report_font(size, True)
    heading = report_font(round(size * 1.28), True)
    title = report_font(round(size * 1.62), True)
    outer = round(size * 1.35)
    inset = round(size * .55)
    row_height = round(size * 2.85)
    filename = unicodedata.normalize("NFC", payload["filename"])
    metrics_font = report_font(round(size * 1.17), True)
    evaluation = report.get("evaluation")
    metrics = []
    metrics_ink = "#f8d88e"
    if evaluation:
        expected = evaluation["expected"]
        correct, recognized = evaluation["correct"], evaluation["recognized"]
        accuracy = f"{100 * correct / expected:.1f}%".replace(".", ",")
        coverage = f"{100 * recognized / expected:.1f}%".replace(".", ",")
        metrics = [
            f"Chính xác {accuracy} ({correct}/{expected})",
            f"Bao phủ {coverage} ({recognized}/{expected})",
        ]
        if correct * 10 > expected * 9 and recognized == expected:
            metrics_ink = "#a7f3d0"
    elif "evaluation" in report:
        metrics = ["Chưa xác định phạm vi Excel"]
    column_widths = [
        round(max(
            size * 4,
            bold.getlength(label),
            max((body.getlength(row["cells"][i]["raw"] or "—") for row in rows), default=0),
            max((body.getlength(row["cells"][i]["expected"] or "—") for row in rows), default=0),
        )) + 2 * inset
        for i, label in enumerate(labels)
    ]
    show_notes = any(row["note"] for row in rows)
    notes_width = round(max(
        bold.getlength("Ghép hàng"),
        max((body.getlength(row["note"]) for row in rows), default=0),
    )) + 2 * inset if show_notes else 0
    table_width = sum(column_widths) + notes_width
    sheet_info = unicodedata.normalize("NFC", f"{payload['workbook']} · {payload['sheet']}")
    right_width = max(
        table_width, round(size * 27), round(body.getlength(sheet_info) + inset),
        max((round(body.getlength(warning) + inset) for warning in warnings), default=0),
    )
    if metrics:
        left_width = max(title.getlength(filename), size * 23)
        metrics_width = max(metrics_font.getlength(line) for line in metrics)
        right_width = max(right_width, round(left_width + metrics_width + outer - width))
    subtitle_y = outer * 3 + inset
    reference_y = subtitle_y + round(size * 1.55)
    image_top = reference_y + round(size * 1.65)
    table_top = image_top + (len(warnings) + 1) * round(size * 1.62)
    picture = Image.new(
        "RGB",
        (outer * 3 + width + right_width,
         max(image_top + height, table_top + (len(rows) + 1) * row_height) + outer),
        "#f5f7fa",
    )
    draw = ImageDraw.Draw(picture)
    draw.rectangle((0, 0, picture.width, outer * 3), fill="#101c30")
    draw.text((outer, outer // 2), filename, fill="white", font=title)
    for i, line in enumerate(metrics):
        draw.text(
            (picture.width - outer, outer // 2 + i * round(size * 1.4)),
            line, anchor="rt", fill=metrics_ink, font=metrics_font,
        )
    legend_x, legend_y = outer, outer * 2
    for fill, ink, label in COLORS.values():
        draw.rounded_rectangle(
            (legend_x, legend_y, legend_x + size, legend_y + size), radius=4, fill=fill, outline=ink,
        )
        legend_x += size + inset
        draw.text((legend_x, legend_y), label, fill="#f8fafc", font=body)
        legend_x += round(body.getlength(label)) + outer

    right = outer * 2 + width
    draw.text((outer, subtitle_y), "Ảnh gốc", fill="#162338", font=heading)
    draw.text((right, subtitle_y), "Đối chiếu với Excel", fill="#162338", font=heading)
    draw.text((right, reference_y), sheet_info, fill="#415065", font=body)
    picture.paste(original, (outer, image_top))
    for row in rows:
        for cell in row["cells"]:
            if cell.get("polygon"):
                points = [
                    (outer + round(x * (width - 1)), image_top + round(y * (height - 1)))
                    for x, y in cell["polygon"]
                ]
                draw.line(points + points[:1], fill=COLORS[cell["status"]][1], width=max(2, size // 9))

    line_step = round(size * 1.62)
    for i, warning in enumerate(warnings):
        draw.text((right, image_top + i * line_step), warning, fill=COLORS["review"][1], font=body)
    if rows:
        draw.text((right, table_top - line_step), "Trong mỗi ô, OCR ở trên và Excel ở dưới.", fill="#415065", font=body)
        x = right
        for label, cell_width in zip(labels + (["Ghép hàng"] if show_notes else []),
                                     column_widths + ([notes_width] if show_notes else [])):
            draw.rectangle((x, table_top, x + cell_width, table_top + row_height), fill="#23354d", outline="#f5f7fa")
            draw.text((x + inset, table_top + inset), label, fill="white", font=bold)
            x += cell_width
        for i, row in enumerate(rows):
            y = table_top + (i + 1) * row_height
            x = right
            for cell, cell_width in zip(row["cells"], column_widths):
                fill, ink, _ = COLORS[cell["status"]]
                draw.rectangle((x, y, x + cell_width, y + row_height), fill=fill, outline="#ffffff")
                draw.text((x + inset, y + 2), cell["raw"] or "—", fill=ink, font=bold)
                draw.text((x + inset, y + size + inset), cell["expected"] or "—", fill="#415065", font=body)
                x += cell_width
            if show_notes:
                draw.rectangle((x, y, x + notes_width, y + row_height), fill="#fff0bf" if row["note"] else "#ffffff", outline="#ffffff")
                draw.text((x + inset, y + inset), row["note"], fill="#704a0d", font=body)
    picture.save(payload["outputPath"], format="PNG")
    return {}
