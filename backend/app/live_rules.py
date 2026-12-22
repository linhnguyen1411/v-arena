"""Configurable live-scoring rules for V-ARENA.

State is stored as {"periods": [[team1, team2], ...], "currentPeriod": idx} so the
same structure works for single-period point sports (badminton, pickleball),
multi-period set sports (tennis games, best-of-3 badminton) and goal sports.
"""

from __future__ import annotations

import copy
from typing import Any

SCORING_MODES = ("points", "games", "goals")

PRESETS: dict[str, dict[str, Any]] = {
    "badminton": {
        "sport": "Cầu lông",
        "scoringMode": "points",
        "pointsToWin": 21,
        "winBy": 2,
        "cap": 30,
        "setsToWin": 1,
        "allowDraw": False,
        "scoreUnit": "điểm",
    },
    "badminton_best_of_3": {
        "sport": "Cầu lông",
        "scoringMode": "points",
        "pointsToWin": 21,
        "winBy": 2,
        "cap": 30,
        "setsToWin": 2,
        "allowDraw": False,
        "scoreUnit": "điểm",
    },
    "pickleball_11": {
        "sport": "Pickleball",
        "scoringMode": "points",
        "pointsToWin": 11,
        "winBy": 2,
        "cap": None,
        "setsToWin": 1,
        "allowDraw": False,
        "scoreUnit": "điểm",
    },
    "pickleball_15": {
        "sport": "Pickleball",
        "scoringMode": "points",
        "pointsToWin": 15,
        "winBy": 2,
        "cap": None,
        "setsToWin": 1,
        "allowDraw": False,
        "scoreUnit": "điểm",
    },
    "tennis": {
        "sport": "Tennis",
        "scoringMode": "games",
        "pointsToWin": 6,
        "winBy": 2,
        "cap": 7,
        "setsToWin": 2,
        "allowDraw": False,
        "scoreUnit": "game",
    },
    "football": {
        "sport": "Bóng đá",
        "scoringMode": "goals",
        "pointsToWin": None,
        "winBy": 1,
        "cap": None,
        "setsToWin": 1,
        "allowDraw": True,
        "scoreUnit": "bàn",
    },
}

PRESET_KEYS = tuple(PRESETS.keys())


def _pick(raw: dict[str, Any], camel: str, snake: str) -> Any:
    if camel in raw:
        return raw[camel]
    if snake in raw:
        return raw[snake]
    return None


def _to_int(value: Any, field: str, *, minimum: int, maximum: int) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Giá trị luật '{field}' không hợp lệ.") from exc
    if number < minimum or number > maximum:
        raise ValueError(f"Giá trị luật '{field}' phải từ {minimum} đến {maximum}.")
    return number


def _rules_label(rules: dict[str, Any]) -> str:
    sport = rules["sport"]
    mode = rules["scoringMode"]
    unit = rules["scoreUnit"]
    if mode == "goals":
        label = f"{sport}: tính {unit} thắng"
        if rules.get("allowDraw"):
            label += " (cho phép hòa)"
        return label
    if mode == "games":
        label = f"{sport}: thắng {rules['pointsToWin']} {unit}, cách biệt {rules['winBy']}"
        if rules.get("cap"):
            label += f", tie-break {rules['cap']}"
        sets = int(rules["setsToWin"])
        label += f" (thắng {sets} set)" if sets > 1 else " (1 set)"
        return label
    label = f"{sport}: {rules['pointsToWin']} {unit}, cách biệt {rules['winBy']}"
    if rules.get("cap"):
        label += f", trần {rules['cap']}"
    sets = int(rules["setsToWin"])
    label += f" (thắng {sets} ván)" if sets > 1 else " (1 ván)"
    return label


def _detect_preset(rules: dict[str, Any]) -> str:
    for key, preset in PRESETS.items():
        if all(rules.get(field) == value for field, value in preset.items()):
            return key
    return "custom"


_RULE_FIELDS = (
    "scoringMode",
    "scoring_mode",
    "pointsToWin",
    "points_to_win",
    "winBy",
    "win_by",
    "cap",
    "setsToWin",
    "sets_to_win",
    "allowDraw",
    "allow_draw",
    "scoreUnit",
    "score_unit",
)


def _default_preset_key(sport_hint: str | None) -> str:
    lowered = (sport_hint or "").lower()
    if "pickle" in lowered:
        return "pickleball_11"
    if "tennis" in lowered or "quần vợt" in lowered:
        return "tennis"
    if "bóng đá" in lowered or "football" in lowered or "soccer" in lowered or "futsal" in lowered:
        return "football"
    return "badminton"


def normalize_rules(raw: dict[str, Any] | None, sport_hint: str | None = None) -> dict[str, Any]:
    """Return a validated, fully-populated rules dict. Accepts camelCase or snake_case."""
    raw = dict(raw or {})
    preset_key = str(raw.get("preset") or "").strip().lower()
    sport_raw = str(_pick(raw, "sport", "sport") or "").strip()
    has_rule_fields = any(field in raw for field in _RULE_FIELDS)

    if preset_key in PRESETS:
        base = dict(PRESETS[preset_key])
    elif not raw or (not has_rule_fields):
        base = dict(PRESETS[_default_preset_key(sport_raw or sport_hint)])
    else:
        mode = str(_pick(raw, "scoringMode", "scoring_mode") or "points").strip().lower()
        if mode not in SCORING_MODES:
            raise ValueError("Chế độ tính điểm không hợp lệ (points, games, goals).")
        base = {
            "sport": sport_raw or (sport_hint or "Cầu lông").strip() or "Cầu lông",
            "scoringMode": mode,
            "pointsToWin": 21 if mode == "points" else (6 if mode == "games" else None),
            "winBy": 2 if mode != "goals" else 1,
            "cap": None,
            "setsToWin": 1,
            "allowDraw": mode == "goals",
            "scoreUnit": "game" if mode == "games" else ("bàn" if mode == "goals" else "điểm"),
        }

    sport = sport_raw or str(base.get("sport") or sport_hint or "Cầu lông").strip() or "Cầu lông"
    if len(sport) > 50:
        raise ValueError("Tên môn thể thao tối đa 50 ký tự.")
    mode = str(_pick(raw, "scoringMode", "scoring_mode") or base.get("scoringMode") or "points").strip().lower()
    if mode not in SCORING_MODES:
        raise ValueError("Chế độ tính điểm không hợp lệ (points, games, goals).")

    sets_raw = _pick(raw, "setsToWin", "sets_to_win")
    if sets_raw in (None, ""):
        sets_raw = base.get("setsToWin", 1)
    sets_to_win = _to_int(sets_raw, "setsToWin", minimum=1, maximum=5)

    win_by_raw = _pick(raw, "winBy", "win_by")
    if win_by_raw in (None, ""):
        win_by_raw = base.get("winBy", 1 if mode == "goals" else 2)
    win_by = _to_int(win_by_raw, "winBy", minimum=1, maximum=10)

    if mode == "goals":
        points_to_win = None
        cap = None
        sets_to_win = 1
        allow_draw_raw = _pick(raw, "allowDraw", "allow_draw")
        allow_draw = bool(base.get("allowDraw", True)) if allow_draw_raw is None else bool(allow_draw_raw)
        score_unit = "bàn"
    else:
        points_raw = _pick(raw, "pointsToWin", "points_to_win")
        if points_raw in (None, ""):
            points_raw = base.get("pointsToWin", 21 if mode == "points" else 6)
        points_to_win = _to_int(points_raw, "pointsToWin", minimum=1, maximum=99)
        if "cap" in raw:
            cap_raw = raw.get("cap")
            cap = None if cap_raw in (None, "", 0, "0") else _to_int(cap_raw, "cap", minimum=1, maximum=199)
        else:
            base_cap = base.get("cap")
            cap = None if base_cap is None else _to_int(base_cap, "cap", minimum=1, maximum=199)
        if cap is not None and cap < points_to_win:
            raise ValueError("Trần điểm (cap) phải lớn hơn hoặc bằng điểm thắng.")
        allow_draw = False
        score_unit = "game" if mode == "games" else "điểm"

    rules: dict[str, Any] = {
        "preset": "custom",
        "sport": sport,
        "scoringMode": mode,
        "pointsToWin": points_to_win,
        "winBy": win_by,
        "cap": cap,
        "setsToWin": sets_to_win,
        "allowDraw": bool(allow_draw),
        "scoreUnit": score_unit,
    }
    rules["preset"] = _detect_preset(rules)
    rules["label"] = _rules_label(rules)
    return rules


def default_rules_for_sport(sport_hint: str | None) -> dict[str, Any]:
    return normalize_rules({"preset": _default_preset_key(sport_hint)}, sport_hint)


def initial_state() -> dict[str, Any]:
    return {"periods": [[0, 0]], "currentPeriod": 0}


def normalize_state(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return initial_state()
    periods_raw = raw.get("periods")
    periods: list[list[int]] = []
    if isinstance(periods_raw, list):
        for item in periods_raw:
            if isinstance(item, (list, tuple)) and len(item) == 2:
                try:
                    periods.append([max(0, int(item[0])), max(0, int(item[1]))])
                except (TypeError, ValueError):
                    continue
    if not periods:
        periods = [[0, 0]]
    try:
        current = int(raw.get("currentPeriod", len(periods) - 1))
    except (TypeError, ValueError):
        current = len(periods) - 1
    current = max(0, min(current, len(periods) - 1))
    return {"periods": periods, "currentPeriod": current}


def state_from_score_text(score: str | None) -> dict[str, Any]:
    periods: list[list[int]] = []
    for raw_set in str(score or "").split(","):
        part = raw_set.strip()
        if not part or "-" not in part:
            continue
        left, right = part.split("-", 1)
        try:
            periods.append([max(0, int(left.strip())), max(0, int(right.strip()))])
        except ValueError:
            return initial_state()
    if not periods:
        return initial_state()
    return {"periods": periods, "currentPeriod": len(periods) - 1}


def period_winner(a: int, b: int, rules: dict[str, Any]) -> int | None:
    if rules.get("scoringMode") == "goals" or rules.get("pointsToWin") is None:
        return None
    target = int(rules["pointsToWin"])
    win_by = int(rules.get("winBy") or 1)
    cap = rules.get("cap")
    if cap is not None:
        cap_value = int(cap)
        if a >= cap_value and a > b:
            return 1
        if b >= cap_value and b > a:
            return 2
    if a >= target and a - b >= win_by:
        return 1
    if b >= target and b - a >= win_by:
        return 2
    return None


def _trim_trailing_empty(periods: list[list[int]]) -> list[list[int]]:
    trimmed = [list(period) for period in periods]
    while len(trimmed) > 1 and trimmed[-1] == [0, 0]:
        trimmed.pop()
    return trimmed


def evaluate_state(state: dict[str, Any], rules: dict[str, Any]) -> dict[str, Any]:
    norm = normalize_state(copy.deepcopy(state))
    periods = norm["periods"]
    current_period = norm["currentPeriod"]
    sets_won = [0, 0]
    for left, right in periods:
        winner = period_winner(left, right, rules)
        if winner == 1:
            sets_won[0] += 1
        elif winner == 2:
            sets_won[1] += 1
    sets_to_win = int(rules.get("setsToWin") or 1)
    finish_suggested = sets_won[0] >= sets_to_win or sets_won[1] >= sets_to_win
    suggested_winner_side = 1 if sets_won[0] >= sets_to_win and sets_won[0] > sets_won[1] else (
        2 if sets_won[1] >= sets_to_win and sets_won[1] > sets_won[0] else None
    )
    current = periods[current_period]
    current_period_winner = period_winner(current[0], current[1], rules)
    period_suggested = current_period_winner is not None and not finish_suggested and len(periods) < sets_to_win * 2 - 1
    can_finalize = finish_suggested or current[0] != current[1]
    return {
        "setsWon": sets_won,
        "currentPeriod": current_period,
        "current": [current[0], current[1]],
        "periodWinnerSide": current_period_winner,
        "periodSuggested": bool(period_suggested),
        "suggestedPeriodWinnerSide": current_period_winner,
        "finishSuggested": bool(finish_suggested),
        "suggestedWinnerSide": suggested_winner_side,
        "canFinalize": bool(can_finalize),
    }


def apply_score_event(state: dict[str, Any], action: str, side: int) -> dict[str, Any]:
    norm = normalize_state(copy.deepcopy(state))
    if side not in (1, 2):
        raise ValueError("Bên ghi điểm không hợp lệ.")
    if action not in ("increment", "decrement"):
        raise ValueError("Thao tác điểm không hợp lệ.")
    idx = 0 if side == 1 else 1
    current = norm["periods"][norm["currentPeriod"]]
    if action == "increment":
        current[idx] += 1
    else:
        if current[idx] <= 0:
            raise ValueError("Điểm không được xuống dưới 0.")
        current[idx] -= 1
    return norm


def next_period(state: dict[str, Any]) -> dict[str, Any]:
    norm = normalize_state(copy.deepcopy(state))
    norm["periods"].append([0, 0])
    norm["currentPeriod"] = len(norm["periods"]) - 1
    return norm


def finalize_result(state: dict[str, Any], rules: dict[str, Any]) -> dict[str, Any]:
    norm = normalize_state(copy.deepcopy(state))
    periods = _trim_trailing_empty(norm["periods"])
    sets = [0, 0]
    for left, right in periods:
        winner = period_winner(left, right, rules)
        if winner is None:
            if left > right:
                winner = 1
            elif right > left:
                winner = 2
        if winner == 1:
            sets[0] += 1
        elif winner == 2:
            sets[1] += 1
        elif rules.get("scoringMode") == "goals":
            raise ValueError("Tỉ số đang hòa, chưa xác định đội thắng để chốt kết quả.")
        elif len(periods) == 1:
            raise ValueError("Tỉ số đang hòa, chưa xác định đội thắng để chốt kết quả.")
    if sets[0] == sets[1]:
        if len(periods) > 1 and periods[-1] == [0, 0]:
            raise ValueError("Chưa có ván nào được tính điểm để chốt kết quả.")
        raise ValueError("Tỉ số đang hòa hoặc chưa phân định thắng thua, chưa thể chốt kết quả.")
    winner_side = 1 if sets[0] > sets[1] else 2
    score_text = ", ".join(f"{left}-{right}" for left, right in periods)
    return {
        "winnerSide": winner_side,
        "scoreText": score_text,
        "periods": periods,
        "setsWon": sets,
    }
