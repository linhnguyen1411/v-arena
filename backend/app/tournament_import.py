from __future__ import annotations

import base64
import csv
import io
import re
import unicodedata
import zipfile
import xml.etree.ElementTree as ET

LEVEL_SCORE = {"A": 4, "B": 3, "C": 2, "D": 1}
VALID_GENDERS = {"male", "female", "other"}

_HEADER_ALIASES = {
    "ten": "name",
    "ho ten": "name",
    "ho va ten": "name",
    "name": "name",
    "full name": "name",
    "van dong vien": "name",
    "ten vdv": "name",
    "vdv": "name",
    "trinh do": "level",
    "level": "level",
    "cap do": "level",
    "nhom trinh do": "level",
    "hang": "level",
    "gioi tinh": "gender",
    "gender": "gender",
    "sex": "gender",
    "phai": "gender",
    "sdt": "phone",
    "so dien thoai": "phone",
    "dien thoai": "phone",
    "phone": "phone",
    "so dt": "phone",
    "stt": "_ignore",
    "no": "_ignore",
    "index": "_ignore",
    "bang": "group",
    "bang dau": "group",
    "ten bang": "group",
    "nhom": "group",
    "nhom bang": "group",
    "group": "group",
}

_GENDER_ALIASES = {
    "male": "male",
    "nam": "male",
    "m": "male",
    "boy": "male",
    "female": "female",
    "nu": "female",
    "f": "female",
    "girl": "female",
    "other": "other",
    "khac": "other",
    "khong ro": "other",
}


class ImportValidationError(ValueError):
    """Raised with a user-facing validation message."""


def _strip_accents(value: str) -> str:
    normalized = unicodedata.normalize("NFD", value.lower())
    without_marks = "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn")
    return without_marks.replace("đ", "d")


def _header_key(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", _strip_accents(str(value or "")))
    return re.sub(r"\s+", " ", cleaned).strip()


def normalize_level(value: str | None) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    level = _strip_accents(raw).upper().strip()
    level = re.sub(r"[^A-Z]", "", level)
    return level if level in LEVEL_SCORE else None


def normalize_gender(value: str | None) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    key = _header_key(raw)
    return _GENDER_ALIASES.get(key)


def _clean_name(value: str) -> str:
    return re.sub(r"\s+", " ", str(value or "").replace("\u00a0", " ")).strip()


def normalize_group_name(value: str | None) -> str | None:
    raw = _clean_name(value or "")
    if not raw:
        return None
    key = _header_key(raw)
    prefixed = re.fullmatch(r"(?:bang|nhom|group)\s+(.+)", key)
    suffix = prefixed.group(1).strip() if prefixed else key
    if re.fullmatch(r"[a-z0-9]{1,2}", suffix):
        return f"Bảng {suffix.upper()}"
    return raw[:50]


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _column_index(ref: str) -> int:
    letters = ""
    for ch in ref:
        if ch.isalpha():
            letters += ch
        else:
            break
    index = 0
    for ch in letters.upper():
        index = index * 26 + (ord(ch) - ord("A") + 1)
    return max(0, index - 1)


def _parse_xlsx(raw: bytes) -> list[list[str]]:
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile as exc:
        raise ImportValidationError("File Excel (.xlsx) không hợp lệ hoặc bị hỏng.") from exc

    with archive:
        names = archive.namelist()
        shared: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            for node in root:
                if _local(node.tag) != "si":
                    continue
                texts = [
                    child.text or ""
                    for child in node.iter()
                    if _local(child.tag) == "t"
                ]
                shared.append("".join(texts))

        sheet_names = sorted(
            name
            for name in names
            if name.startswith("xl/worksheets/sheet") and name.endswith(".xml")
        )
        if not sheet_names:
            raise ImportValidationError("File Excel không có sheet dữ liệu.")
        sheet = ET.fromstring(archive.read(sheet_names[0]))

    rows: list[list[str]] = []
    for row_node in sheet.iter():
        if _local(row_node.tag) != "row":
            continue
        cells: dict[int, str] = {}
        for cell in row_node:
            if _local(cell.tag) != "c":
                continue
            ref = cell.attrib.get("r", "")
            col = _column_index(ref) if ref else len(cells)
            cell_type = cell.attrib.get("t", "")
            if cell_type == "s":
                value_node = next((c for c in cell if _local(c.tag) == "v"), None)
                try:
                    text = shared[int(value_node.text)] if value_node is not None and value_node.text else ""
                except (ValueError, IndexError):
                    text = ""
            elif cell_type == "inlineStr":
                text = "".join(
                    node.text or ""
                    for node in cell.iter()
                    if _local(node.tag) == "t"
                )
            else:
                value_node = next((c for c in cell if _local(c.tag) == "v"), None)
                text = value_node.text if value_node is not None and value_node.text else ""
            cells[col] = text
        if cells:
            width = max(cells) + 1
            rows.append([cells.get(i, "") for i in range(width)])
    return rows


def _parse_delimited(text: str) -> list[list[str]]:
    clean = text.replace("\ufeff", "").replace("\r\n", "\n").replace("\r", "\n")
    lines = [line for line in clean.split("\n") if line.strip()]
    if not lines:
        return []
    sample = lines[0]
    delimiter = "\t" if "\t" in sample else ";" if sample.count(";") > sample.count(",") else ","
    reader = csv.reader(io.StringIO("\n".join(lines)), delimiter=delimiter)
    return [[cell.strip() for cell in row] for row in reader if any(str(cell).strip() for cell in row)]


def _extract_players(
    rows: list[list[str]],
    *,
    require_group: bool = False,
) -> tuple[list[dict], list[str]]:
    if not rows:
        raise ImportValidationError("Không tìm thấy dữ liệu VĐV trong nội dung nhập.")

    header_cells = rows[0]
    header_map: dict[int, str] = {}
    for index, cell in enumerate(header_cells):
        mapped = _HEADER_ALIASES.get(_header_key(cell))
        if mapped and mapped != "_ignore":
            header_map[index] = mapped
    has_header = len(header_map) >= 2 and "name" in header_map.values()
    if has_header:
        data_rows = rows[1:]
        columns = header_map
    else:
        data_rows = rows
        columns = {0: "name", 1: "level", 2: "gender", 3: "phone"}

    name_col = next((idx for idx, key in columns.items() if key == "name"), None)
    level_col = next((idx for idx, key in columns.items() if key == "level"), None)
    gender_col = next((idx for idx, key in columns.items() if key == "gender"), None)
    phone_col = next((idx for idx, key in columns.items() if key == "phone"), None)
    group_col = next((idx for idx, key in columns.items() if key == "group"), None)
    if name_col is None:
        raise ImportValidationError(
            "Không tìm thấy cột Tên VĐV. Cần cột Tên, Trình độ (A/B/C/D) và Giới tính."
        )
    if require_group and group_col is None:
        raise ImportValidationError(
            "Chế độ 'Đã có sẵn bảng đấu' cần cột 'Bảng' trong file/danh sách "
            "(ví dụ: A, B hoặc Bảng A, Bảng B)."
        )

    players: list[dict] = []
    errors: list[str] = []
    offset = 2 if has_header else 1
    seen: dict[str, int] = {}
    for row_index, row in enumerate(data_rows, start=offset):
        def pick(col: int | None) -> str:
            if col is None or col >= len(row):
                return ""
            return str(row[col] or "").strip()

        name = _clean_name(pick(name_col))
        raw_level = pick(level_col)
        raw_gender = pick(gender_col)
        phone = pick(phone_col) or None
        raw_group = pick(group_col)
        group = normalize_group_name(raw_group)

        row_errors: list[str] = []
        if not name:
            row_errors.append("thiếu Tên VĐV")
        elif len(name) > 120:
            row_errors.append("Tên VĐV quá dài")
        level = normalize_level(raw_level)
        if not raw_level:
            row_errors.append("thiếu Trình độ (A/B/C/D)")
        elif level is None:
            row_errors.append(f"Trình độ '{raw_level}' không hợp lệ (chỉ nhận A, B, C hoặc D)")
        gender = normalize_gender(raw_gender)
        if not raw_gender:
            row_errors.append("thiếu Giới tính (Nam/Nữ/Khác)")
        elif gender is None:
            row_errors.append(f"Giới tính '{raw_gender}' không hợp lệ (chỉ nhận Nam, Nữ hoặc Khác)")
        if require_group and not group:
            row_errors.append("thiếu Bảng")
        elif len(_clean_name(raw_group)) > 50:
            row_errors.append("Tên bảng quá dài (tối đa 50 ký tự)")

        if row_errors:
            errors.append(f"Dòng {row_index}: " + "; ".join(row_errors))
            continue

        key = _header_key(name)
        if key in seen:
            errors.append(f"Dòng {row_index}: VĐV '{name}' bị trùng với dòng {seen[key]}")
            continue
        seen[key] = row_index
        players.append(
            {
                "name": name,
                "level": level,
                "gender": gender,
                "phone": phone,
                "group": group,
                "row": row_index,
            }
        )

    if errors:
        shown = errors[:10]
        suffix = f" (... còn {len(errors) - 10} lỗi khác)" if len(errors) > 10 else ""
        raise ImportValidationError("Dữ liệu nhập có lỗi: " + " | ".join(shown) + suffix)
    if len(players) < 2:
        raise ImportValidationError("Cần ít nhất 2 VĐV hợp lệ để ghép cặp và chia bảng.")
    return players, []


def parse_players(
    *,
    filename: str | None = None,
    text: str | None = None,
    base64_content: str | None = None,
    require_group: bool = False,
) -> list[dict]:
    """Parse players from XLSX (base64) or delimited text (CSV/TSV/pasted)."""
    if base64_content and base64_content.strip():
        try:
            raw = base64.b64decode(base64_content.split(",", 1)[-1], validate=False)
        except Exception as exc:  # noqa: BLE001
            raise ImportValidationError("Không giải mã được nội dung file.") from exc
        rows = _parse_xlsx(raw)
    elif text and text.strip():
        rows = _parse_delimited(text)
    elif filename and filename.lower().endswith(".xlsx") and text:
        rows = _parse_xlsx(text.encode("utf-8"))
    else:
        raise ImportValidationError(
            "Vui lòng dán danh sách (CSV/TSV) hoặc tải lên file .xlsx. "
            "Nội dung cần có các cột: Tên VĐV, Trình độ (A/B/C/D), Giới tính."
        )
    players, _ = _extract_players(rows, require_group=require_group)
    return players


def _team_payload(player1: dict, player2: dict | None, strength: float) -> dict:
    def clean_player(player: dict) -> dict:
        return {
            "name": player["name"],
            "level": player["level"],
            "gender": player["gender"],
            "phone": player.get("phone"),
        }

    if player2 is None:
        name = f"{player1['name']} (chờ ghép đồng đội)"
        level = player1["level"]
        gender = player1["gender"]
        is_pending = True
    else:
        levels = sorted(
            (player1["level"], player2["level"]),
            key=lambda value: LEVEL_SCORE.get(value, 0),
            reverse=True,
        )
        name = f"{player1['name']} / {player2['name']}"
        level = "-".join(levels)
        gender = player1["gender"] if player1["gender"] == player2["gender"] else "mixed"
        is_pending = False
    return {
        "name": name,
        "level": level,
        "gender": gender,
        "isPending": is_pending,
        "strength": round(float(strength), 2),
        "player1": clean_player(player1),
        "player2": clean_player(player2) if player2 is not None else None,
    }


def build_balanced_teams(players: list[dict]) -> list[dict]:
    """Pair strongest with weakest inside each gender group so team strengths are balanced."""
    by_gender: dict[str, list[dict]] = {}
    for player in players:
        by_gender.setdefault(player["gender"], []).append(player)

    teams: list[dict] = []
    leftovers: list[dict] = []
    for gender in ("male", "female", "other"):
        pool = sorted(
            by_gender.get(gender, []),
            key=lambda player: (-LEVEL_SCORE[player["level"]], player["name"].lower()),
        )
        left, right = 0, len(pool) - 1
        while left < right:
            first, second = pool[left], pool[right]
            strength = (LEVEL_SCORE[first["level"]] + LEVEL_SCORE[second["level"]]) / 2
            teams.append(_team_payload(first, second, strength))
            left += 1
            right -= 1
        if left == right:
            leftovers.append(pool[left])

    leftovers.sort(key=lambda player: (-LEVEL_SCORE[player["level"]], player["name"].lower()))
    left, right = 0, len(leftovers) - 1
    while left < right:
        first, second = leftovers[left], leftovers[right]
        strength = (LEVEL_SCORE[first["level"]] + LEVEL_SCORE[second["level"]]) / 2
        teams.append(_team_payload(first, second, strength))
        left += 1
        right -= 1
    if left == right:
        only = leftovers[left]
        teams.append(_team_payload(only, None, float(LEVEL_SCORE[only["level"]])))

    teams.sort(key=lambda team: (-team["strength"], team["name"].lower()))
    return teams


def _group_name(index: int) -> str:
    return f"Bảng {chr(ord('A') + index)}"


def draw_groups(teams: list[dict], group_count: int | None, max_groups: int) -> list[dict]:
    team_count = len(teams)
    if team_count == 0:
        raise ImportValidationError("Không có đội nào để chia bảng.")
    if group_count is None:
        groups_total = min(4, team_count)
    else:
        try:
            groups_total = int(group_count)
        except (TypeError, ValueError) as exc:
            raise ImportValidationError("Số bảng không hợp lệ.") from exc
    if groups_total < 1:
        raise ImportValidationError("Số bảng phải ít nhất là 1.")
    if groups_total > max_groups:
        raise ImportValidationError(
            f"Số bảng tối đa hiện tại là {max_groups} bảng. "
            "Có thể cấu hình qua biến môi trường VARENA_MAX_TOURNAMENT_GROUPS."
        )
    if groups_total > team_count:
        raise ImportValidationError(
            f"Không thể chia {team_count} đội vào {groups_total} bảng. "
            f"Giảm số bảng xuống tối đa {team_count}."
        )

    ordered = sorted(teams, key=lambda team: (-team["strength"], team["name"].lower()))
    buckets: list[list[dict]] = [[] for _ in range(groups_total)]
    for index, team in enumerate(ordered):
        round_no, position = divmod(index, groups_total)
        target = position if round_no % 2 == 0 else groups_total - 1 - position
        buckets[target].append(team)
    return [
        {
            "name": _group_name(index),
            "teams": sorted(
                bucket,
                key=lambda team: (-team["strength"], team["name"].lower()),
            ),
        }
        for index, bucket in enumerate(buckets)
    ]


def _natural_group_key(value: str) -> tuple[str, int, str]:
    match = re.search(r"(\d+)$", value)
    if match:
        return (value[: match.start()].strip().lower(), int(match.group(1)), value.lower())
    return (value.lower(), 0, value.lower())


def _draw_existing_groups(players: list[dict], max_groups: int) -> list[dict]:
    grouped: dict[str, tuple[str, list[dict]]] = {}
    for player in players:
        name = player.get("group")
        if not name:
            raise ImportValidationError(
                f"Dòng {player.get('row', '?')}: thiếu Bảng cho VĐV '{player.get('name', '')}'."
            )
        key = _header_key(name)
        if key not in grouped:
            grouped[key] = (name, [])
        grouped[key][1].append(player)
    if len(grouped) > max_groups:
        raise ImportValidationError(
            f"Số bảng tối đa hiện tại là {max_groups} bảng. "
            "Có thể cấu hình qua biến môi trường VARENA_MAX_TOURNAMENT_GROUPS."
        )
    groups: list[dict] = []
    for name, pool in sorted(grouped.values(), key=lambda item: _natural_group_key(item[0])):
        teams = build_balanced_teams(pool)
        groups.append(
            {
                "name": name,
                "teams": sorted(
                    teams,
                    key=lambda team: (-team["strength"], team["name"].lower()),
                ),
            }
        )
    return groups


def build_import_preview(
    players: list[dict],
    *,
    group_count: int | None,
    max_groups: int,
    mode: str = "auto",
) -> dict:
    if mode in ("existing", "preset"):
        mode = "existing"
        groups = _draw_existing_groups(players, max_groups)
        teams = [team for group in groups for team in group["teams"]]
    else:
        mode = "auto"
        teams = build_balanced_teams(players)
        groups = draw_groups(teams, group_count, max_groups)
    pending_count = sum(1 for team in teams if team["isPending"])
    warnings: list[str] = []
    if pending_count:
        warnings.append(
            f"Có {pending_count} đội chờ bổ sung (VĐV lẻ chưa ghép được đồng đội). "
            "Các đội này sẽ không được xếp lịch cho đến khi bổ sung đủ người."
        )
    if len(players) % 2 == 1:
        warnings.append("Số VĐV là số lẻ nên sẽ có 1 đội chờ bổ sung.")
    return {
        "totalPlayers": len(players),
        "teamCount": len(teams),
        "pendingTeamCount": pending_count,
        "groupCount": len(groups),
        "maxGroups": max_groups,
        "mode": mode,
        "levelSummary": {
            level: sum(1 for player in players if player["level"] == level)
            for level in ("A", "B", "C", "D")
        },
        "genderSummary": {
            gender: sum(1 for player in players if player["gender"] == gender)
            for gender in ("male", "female", "other")
        },
        "groups": groups,
        "warnings": warnings,
    }


def _xlsx_sheet_xml(rows: list[list[str]], column_widths: list[int] | None = None) -> str:
    from xml.sax.saxutils import escape

    cols_xml = ""
    if column_widths:
        cols = "".join(
            f'<col min="{index}" max="{index}" width="{width}" customWidth="1"/>'
            for index, width in enumerate(column_widths, start=1)
        )
        cols_xml = f"<cols>{cols}</cols>"
    rows_xml = []
    for row_index, row in enumerate(rows, start=1):
        cells = []
        for col_index, value in enumerate(row):
            col = ""
            n = col_index + 1
            while n:
                n, rem = divmod(n - 1, 26)
                col = chr(ord("A") + rem) + col
            style = ' s="1"' if row_index == 1 else ""
            cells.append(
                f'<c r="{col}{row_index}" t="inlineStr"{style}>'
                f'<is><t xml:space="preserve">{escape(str(value or ""))}</t></is></c>'
            )
        rows_xml.append(f'<row r="{row_index}">{"".join(cells)}</row>')
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"{cols_xml}<sheetData>{''.join(rows_xml)}</sheetData></worksheet>"
    )


def build_import_template_xlsx() -> bytes:
    headers = ["Tên VĐV", "Trình độ", "Giới tính", "SĐT", "Bảng"]
    guide_rows = [
        ["HƯỚNG DẪN NHẬP DANH SÁCH VĐV"],
        ["- Mỗi VĐV nhập trên một dòng ở sheet 'Danh sach VDV'."],
        ["- Cột bắt buộc: Tên VĐV, Trình độ (A/B/C/D), Giới tính (Nam/Nữ/Khác)."],
        ["- Cột SĐT không bắt buộc."],
        ["- Cột Bảng dùng cho chế độ 'Đã có sẵn bảng đấu': nhập A, B, C... hoặc Bảng A, Bảng B..."],
        ["- Với chế độ 'Tự động chia bảng', có thể để trống cột Bảng."],
        ["- Ví dụ: Nguyễn Văn A | A | Nam | 0900000000 | A"],
    ]
    sheet1 = _xlsx_sheet_xml([headers], column_widths=[28, 12, 14, 18, 14])
    sheet2 = _xlsx_sheet_xml(guide_rows, column_widths=[98])
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        "</Types>"
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    workbook = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        "<sheets>"
        '<sheet name="Danh sach VDV" sheetId="1" r:id="rId1"/>'
        '<sheet name="Huong dan" sheetId="2" r:id="rId2"/>'
        "</sheets></workbook>"
    )
    workbook_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        "</Relationships>"
    )
    styles = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'
        '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
        '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>'
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
        "</styleSheet>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", root_rels)
        archive.writestr("xl/workbook.xml", workbook)
        archive.writestr("xl/_rels/workbook.xml.rels", workbook_rels)
        archive.writestr("xl/styles.xml", styles)
        archive.writestr("xl/worksheets/sheet1.xml", sheet1)
        archive.writestr("xl/worksheets/sheet2.xml", sheet2)
    return buffer.getvalue()
