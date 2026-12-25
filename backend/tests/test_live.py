"""Realtime live-scoring tests (stdlib unittest, real uvicorn subprocess)."""

from __future__ import annotations

import http.client
import json
import threading
import time
import unittest
import uuid
from urllib.parse import urlsplit

from tests.test_satellite import AppServer, http_request

SUPER_USER = "test-super"
SUPER_PASS = "TestSuperPass2026x"


class LiveServerFactory:
    @classmethod
    def start_server(cls, **overrides):
        env = {
            "CMS_BASE_URL": "",
            "CMS_SATELLITE_TOKEN": "",
            "CMS_CALLBACK_SECRET": "",
            "VARENA_ENV": "production",
        }
        env.update(overrides)
        return AppServer(env).start()


class LiveBase(unittest.TestCase):
    server: AppServer

    @classmethod
    def setUpClass(cls):
        cls.server = LiveServerFactory.start_server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def api(self, method, path, body=None, headers=None, timeout=8.0):
        return http_request(
            method, self.server.base + path, body=body, headers=headers, timeout=timeout
        )

    def make_club(self, suffix=None, **overrides):
        suffix = suffix or uuid.uuid4().hex[:8]
        payload = {
            "name": f"CLB Live {suffix}",
            "slug": f"clb-live-{suffix}",
            "adminUsername": f"admin_live_{suffix}",
            "adminPassword": "AdminPass!2026",
            "viewPassword": "ViewPass!2026",
            "phone": "0900000009",
            "description": "CLB kiểm thử live",
            "location": "TP.HCM",
            "sport": "Cầu lông",
            "region": "TP. Hồ Chí Minh",
        }
        payload.update(overrides)
        status, body, _ = self.api("POST", "/api/clubs", body=payload)
        self.assertEqual(status, 201, body)
        club = body["club"]
        admin_headers = {"X-Club-Token": body["adminToken"]}
        return club, admin_headers

    def view_headers(self, club, view_password="ViewPass!2026"):
        status, body, _ = self.api(
            "POST",
            "/api/clubs/verify-view",
            body={"slug": club["slug"], "password": view_password},
        )
        self.assertEqual(status, 200, body)
        return {"X-View-Token": body["viewToken"]}

    def make_member(self, club_id, headers, name):
        status, body, _ = self.api(
            "POST", f"/api/clubs/{club_id}/members", body={"name": name}, headers=headers
        )
        self.assertEqual(status, 201, body)
        return body["id"]

    def make_tournament(self, club_id, headers, **overrides):
        payload = {
            "name": "Giải live " + uuid.uuid4().hex[:6],
            "description": "test live",
            "format": "knockout",
            "matchType": "doubles",
            "startDate": "2026-01-01",
            "endDate": "2026-01-02",
            "groupCount": 1,
        }
        payload.update(overrides)
        status, body, _ = self.api(
            "POST", f"/api/clubs/{club_id}/tournaments", body=payload, headers=headers
        )
        self.assertEqual(status, 201, body)
        return body

    def start_tournament(self, tid, headers):
        status, body, _ = self.api(
            "POST", f"/api/tournaments/{tid}/start", headers=headers
        )
        self.assertEqual(status, 200, body)
        return body

    def add_team(self, tid, headers, name, group_id=None):
        payload = {"name": name, "player1Name": f"{name} A", "player2Name": f"{name} B"}
        if group_id is not None:
            payload["groupId"] = group_id
        status, body, _ = self.api(
            "POST", f"/api/tournaments/{tid}/teams", body=payload, headers=headers
        )
        self.assertEqual(status, 201, body)
        return body

    def add_match(self, tid, headers, team1_id, team2_id, **overrides):
        payload = {
            "stage": "final",
            "roundName": "Chung kết",
            "team1Id": team1_id,
            "team2Id": team2_id,
            "orderIndex": 0,
        }
        payload.update(overrides)
        status, body, _ = self.api(
            "POST", f"/api/tournaments/{tid}/matches", body=payload, headers=headers
        )
        self.assertEqual(status, 201, body)
        return body

    def create_tournament_live(self, club_id, headers, match_id, **overrides):
        payload = {"kind": "tournament", "tournamentMatchId": match_id}
        payload.update(overrides)
        status, body, _ = self.api(
            "POST", f"/api/clubs/{club_id}/live", body=payload, headers=headers
        )
        self.assertEqual(status, 201, body)
        return body

    def create_club_live(self, club_id, headers, **overrides):
        payload = {
            "kind": "club",
            "matchType": "doubles",
            "team1Name": "Cặp 1",
            "team2Name": "Cặp 2",
            "lossFeePerPlayer": 20000,
        }
        payload.update(overrides)
        status, body, _ = self.api(
            "POST", f"/api/clubs/{club_id}/live", body=payload, headers=headers
        )
        self.assertEqual(status, 201, body)
        return body

    def post_event(self, live_id, headers, action, side=None, event_id=None, client_ts=None):
        payload = {
            "eventId": event_id or uuid.uuid4().hex,
            "action": action,
            "side": side,
            "clientTimestamp": client_ts or "2026-12-21T10:00:00.000Z",
        }
        return self.api("POST", f"/api/live/{live_id}/events", body=payload, headers=headers)

    def referee_headers(self, body):
        return {"X-Referee-Token": body["referee"]["token"]} if body.get("referee") else {}

    def setup_match_live(self, **live_overrides):
        """Club + started knockout tournament with 2 teams + final match + live session."""
        suffix = uuid.uuid4().hex[:8]
        club, admin = self.make_club(suffix=suffix)
        t = self.make_tournament(
            club["id"], admin, liveRules={"preset": "badminton"}
        )
        self.start_tournament(t["id"], admin)
        t1 = self.add_team(t["id"], admin, "Đội Một")
        t2 = self.add_team(t["id"], admin, "Đội Hai")
        match = self.add_match(t["id"], admin, t1["id"], t2["id"])
        session = self.create_tournament_live(
            club["id"], admin, match["id"], refereeName="Trọng tài Chính", **live_overrides
        )
        return {
            "club": club,
            "admin": admin,
            "tournament": t,
            "teams": (t1, t2),
            "match": match,
            "session": session,
            "live": session["live"],
            "referee": self.referee_headers(session),
        }


class LiveRulesTests(LiveBase):
    def test_rules_presets_and_tournament_config(self):
        club, admin = self.make_club(suffix="rules01")
        default_t = self.make_tournament(club["id"], admin, sport="Cầu lông")
        self.assertEqual(default_t["liveRules"]["pointsToWin"], 21)
        self.assertEqual(default_t["liveRules"]["winBy"], 2)
        self.assertEqual(default_t["liveRules"]["cap"], 30)
        self.assertEqual(default_t["liveRules"]["setsToWin"], 1)
        self.assertIn("21", default_t["liveRules"]["label"])

        pickle_t = self.make_tournament(
            club["id"], admin, sport="Pickleball", liveRules={"preset": "pickleball_15"}
        )
        status, detail, _ = self.api(
            "GET", f"/api/tournaments/{pickle_t['id']}", headers=admin
        )
        self.assertEqual(status, 200)
        rules = detail["tournament"]["liveRules"]
        self.assertEqual(rules["pointsToWin"], 15)
        self.assertEqual(rules["scoringMode"], "points")
        self.assertEqual(rules["preset"], "pickleball_15")

        # Update tournament rules
        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{pickle_t['id']}",
            body={"liveRules": {"preset": "badminton_best_of_3"}},
            headers=admin,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["liveRules"]["setsToWin"], 2)
        self.assertEqual(updated["liveRules"]["preset"], "badminton_best_of_3")

        # Invalid rules rejected
        status, bad, _ = self.api(
            "PUT",
            f"/api/tournaments/{pickle_t['id']}",
            body={"liveRules": {"scoringMode": "points", "pointsToWin": 21, "cap": 10}},
            headers=admin,
        )
        self.assertEqual(status, 400, bad)
        self.assertIn("cap", bad["error"].lower())

        # Tennis & football presets open in data structure
        tennis = self.create_club_live(
            club["id"], admin, rules={"preset": "tennis"}, team1Name="Ace", team2Name="Deuce"
        )
        self.assertEqual(tennis["live"]["rules"]["scoringMode"], "games")
        self.assertEqual(tennis["live"]["rules"]["pointsToWin"], 6)
        self.assertEqual(tennis["live"]["rules"]["setsToWin"], 2)
        self.assertEqual(tennis["live"]["rules"]["cap"], 7)

        football = self.create_club_live(
            club["id"], admin, rules={"preset": "football"}, team1Name="Đỏ", team2Name="Xanh"
        )
        self.assertEqual(football["live"]["rules"]["scoringMode"], "goals")
        self.assertEqual(football["live"]["rules"]["pointsToWin"], None)
        self.assertTrue(football["live"]["rules"]["allowDraw"])
        self.assertEqual(football["live"]["score"]["team1"], 0)

        # Rules lock after first point
        live_id = tennis["live"]["id"]
        status, patched, _ = self.api(
            "PATCH",
            f"/api/live/{live_id}",
            body={"rules": {"preset": "badminton"}},
            headers=admin,
        )
        self.assertEqual(status, 200, patched)
        self.assertEqual(patched["rules"]["preset"], "badminton")
        self.assertFalse(patched["rulesLocked"])
        status, body, _ = self.post_event(live_id, admin, "increment", 1)
        self.assertEqual(status, 200, body)
        self.assertTrue(body["rulesLocked"])
        status, locked, _ = self.api(
            "PATCH",
            f"/api/live/{live_id}",
            body={"rules": {"preset": "tennis"}},
            headers=admin,
        )
        self.assertEqual(status, 400, locked)
        self.assertIn("không thể đổi luật", locked["error"].lower())

    def test_rules_engine_thresholds_cap_and_tie_break(self):
        club, admin = self.make_club(suffix="rules02")
        # Badminton cap 30: 29-29 -> 30-29 finishes
        session = self.create_club_live(
            club["id"],
            admin,
            team1Name="A",
            team2Name="B",
            rules={"preset": "badminton"},
        )
        live_id = session["live"]["id"]
        for _ in range(29):
            status, body, _ = self.post_event(live_id, admin, "increment", 1)
            self.assertEqual(status, 200, body)
            status, body, _ = self.post_event(live_id, admin, "increment", 2)
            self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 29)
        self.assertEqual(body["score"]["team2"], 29)
        self.assertFalse(body["evaluation"]["finishSuggested"])
        status, body, _ = self.post_event(live_id, admin, "increment", 1)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 30)
        self.assertTrue(body["evaluation"]["finishSuggested"])
        self.assertEqual(body["evaluation"]["suggestedWinnerSide"], 1)

        # Pickleball 11 win by 2: 11-10 not finished, 12-10 finished
        pb = self.create_club_live(
            club["id"],
            admin,
            team1Name="P1",
            team2Name="P2",
            rules={"preset": "pickleball_11"},
        )
        pb_id = pb["live"]["id"]
        for _ in range(10):
            self.post_event(pb_id, admin, "increment", 1)
            self.post_event(pb_id, admin, "increment", 2)
        status, body, _ = self.post_event(pb_id, admin, "increment", 1)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 11)
        self.assertFalse(body["evaluation"]["finishSuggested"])
        status, blocked, _ = self.post_event(pb_id, admin, "next_period")
        self.assertEqual(status, 400, blocked)
        status, body, _ = self.post_event(pb_id, admin, "increment", 1)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 12)
        self.assertTrue(body["evaluation"]["finishSuggested"])

        # Football goals: no auto finish at any score; tie cannot finalize
        fb = self.create_club_live(
            club["id"],
            admin,
            team1Name="Đỏ",
            team2Name="Xanh",
            rules={"preset": "football"},
        )
        fb_id = fb["live"]["id"]
        for _ in range(3):
            self.post_event(fb_id, admin, "increment", 1)
        status, body, _ = self.post_event(fb_id, admin, "increment", 2)
        self.assertEqual(status, 200, body)
        self.assertFalse(body["evaluation"]["finishSuggested"])
        self.assertEqual(body["score"]["team1"], 3)
        status, body, _ = self.post_event(fb_id, admin, "increment", 2)
        status, body, _ = self.post_event(fb_id, admin, "increment", 2)
        self.assertEqual(body["score"]["team2"], 3)
        status, tie, _ = self.api(
            "POST",
            f"/api/live/{fb_id}/finalize",
            body={"confirm": True},
            headers=admin,
        )
        self.assertEqual(status, 400, tie)
        self.assertIn("hòa", tie["error"].lower())


class LiveEventsTests(LiveBase):
    def test_points_undo_history_zero_floor_and_dedupe(self):
        club, admin = self.make_club(suffix="events01")
        session = self.create_club_live(
            club["id"], admin, refereeName="TT Minh", rules={"preset": "badminton"}
        )
        live = session["live"]
        live_id = live["id"]
        ref = self.referee_headers(session)

        # Missing eventId rejected
        status, body, _ = self.api(
            "POST",
            f"/api/live/{live_id}/events",
            body={"action": "increment", "side": 1},
            headers=ref,
        )
        self.assertIn(status, (400, 422), body)

        # +1 side 1
        status, body, _ = self.post_event(live_id, ref, "increment", 1, event_id="evt-1")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 1)
        self.assertEqual(body["score"]["team2"], 0)
        self.assertFalse(body["duplicate"])
        self.assertEqual(body["controller"]["label"], "TT Minh")
        self.assertTrue(body["undoAvailable"])
        self.assertEqual(body["history"][0]["actorName"], "TT Minh")
        self.assertEqual(body["history"][0]["before"]["periods"], [[0, 0]])
        self.assertEqual(body["history"][0]["after"]["periods"], [[1, 0]])
        self.assertEqual(body["history"][0]["eventId"], "evt-1")
        self.assertTrue(body["history"][0]["createdAt"])

        # Duplicate resend same eventId is ignored
        status, dup, _ = self.post_event(live_id, ref, "increment", 1, event_id="evt-1")
        self.assertEqual(status, 200, dup)
        self.assertTrue(dup["duplicate"])
        self.assertEqual(dup["score"]["team1"], 1)
        self.assertEqual(len(dup["history"]), 1)

        # -1 back to 0
        status, body, _ = self.post_event(live_id, ref, "decrement", 1, event_id="evt-2")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 0)
        self.assertEqual(len(body["history"]), 2)
        self.assertEqual(body["history"][0]["action"], "decrement")
        self.assertEqual(body["history"][0]["before"]["periods"], [[1, 0]])
        self.assertEqual(body["history"][0]["after"]["periods"], [[0, 0]])

        # Cannot go below 0
        status, floor, _ = self.post_event(live_id, ref, "decrement", 1, event_id="evt-3")
        self.assertEqual(status, 400, floor)
        self.assertIn("dưới 0", floor["error"])
        status, snap, _ = self.api("GET", f"/api/live/{live_id}", headers=ref)
        self.assertEqual(status, 200)
        self.assertEqual(snap["score"]["team1"], 0)
        self.assertEqual(len(snap["history"]), 2)

        # Sequence then undo: +1(A), +1(B), +1(B), undo -> [1,1]
        self.post_event(live_id, ref, "increment", 1, event_id="evt-4")
        self.post_event(live_id, ref, "increment", 2, event_id="evt-5")
        status, body, _ = self.post_event(live_id, ref, "increment", 2, event_id="evt-6")
        self.assertEqual(body["score"]["team1"], 1)
        self.assertEqual(body["score"]["team2"], 2)
        status, body, _ = self.post_event(live_id, ref, "undo", event_id="evt-7")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 1)
        self.assertEqual(body["score"]["team2"], 1)
        newest = body["history"][0]
        self.assertEqual(newest["action"], "undo")
        self.assertEqual(newest["targetSeq"], body["history"][1]["seq"])
        self.assertTrue(body["history"][1]["undone"])
        self.assertEqual(body["history"][1]["undoneBy"], "evt-7")
        self.assertEqual(body["history"][1]["after"], newest["before"])

        # Undo again targets evt-5
        status, body, _ = self.post_event(live_id, ref, "undo", event_id="evt-8")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 1)
        self.assertEqual(body["score"]["team2"], 0)
        target = next(h for h in body["history"] if h["eventId"] == "evt-5")
        self.assertEqual(body["history"][0]["targetSeq"], target["seq"])
        self.assertTrue(target["undone"])

        # Admin scoring is attributed correctly
        status, body, _ = self.post_event(live_id, admin, "increment", 2, event_id="evt-9")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["history"][0]["actorRole"], "admin")
        self.assertTrue(body["history"][0]["actorName"].startswith("Admin: "))
        self.assertEqual(body["controller"]["isAdmin"], True)

    def test_multi_period_best_of_three_and_undo_across_period(self):
        club, admin = self.make_club(suffix="period01")
        session = self.create_club_live(
            club["id"],
            admin,
            team1Name="Cặp A",
            team2Name="Cặp B",
            refereeName="TT Ván",
            rules={
                "scoringMode": "points",
                "pointsToWin": 2,
                "winBy": 1,
                "setsToWin": 2,
                "cap": None,
            },
        )
        live_id = session["live"]["id"]
        ref = self.referee_headers(session)

        for _ in range(2):
            status, body, _ = self.post_event(live_id, ref, "increment", 1)
            self.assertEqual(status, 200, body)
        self.assertTrue(body["evaluation"]["periodSuggested"])
        self.assertFalse(body["evaluation"]["finishSuggested"])
        self.assertEqual(body["evaluation"]["setsWon"], [1, 0])

        status, body, _ = self.post_event(live_id, ref, "next_period", event_id="period-2")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["currentPeriod"], 1)
        self.assertEqual(body["score"]["periods"], [[2, 0], [0, 0]])
        self.assertEqual(body["history"][0]["action"], "next_period")

        # Undo the last point of period 1: reverts period switch too
        status, body, _ = self.post_event(live_id, ref, "undo", event_id="undo-p1")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["currentPeriod"], 0)
        self.assertEqual(body["score"]["periods"], [[1, 0]])
        next_period_event = next(
            h for h in body["history"] if h["eventId"] == "period-2"
        )
        self.assertTrue(next_period_event["undone"])

        # Finish period 1 then period 2 for side 2 -> sets 1-1 -> period 3
        self.post_event(live_id, ref, "increment", 1)
        status, body, _ = self.post_event(live_id, ref, "next_period")
        self.assertEqual(status, 200, body)
        for _ in range(2):
            status, body, _ = self.post_event(live_id, ref, "increment", 2)
        self.assertEqual(body["evaluation"]["setsWon"], [1, 1])
        self.assertTrue(body["evaluation"]["periodSuggested"])
        self.assertFalse(body["evaluation"]["finishSuggested"])
        status, body, _ = self.post_event(live_id, ref, "next_period")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["currentPeriod"], 2)
        for _ in range(2):
            status, body, _ = self.post_event(live_id, ref, "increment", 1)
        self.assertTrue(body["evaluation"]["finishSuggested"])
        self.assertEqual(body["evaluation"]["suggestedWinnerSide"], 1)
        self.assertEqual(body["evaluation"]["setsWon"], [2, 1])

        status, finalized, _ = self.api(
            "POST",
            f"/api/live/{live_id}/finalize",
            body={"confirm": True, "eventId": "fin-1"},
            headers=ref,
        )
        self.assertEqual(status, 200, finalized)
        self.assertEqual(finalized["finalScore"], "2-0, 0-2, 2-0")
        self.assertEqual(finalized["finalWinnerSide"], 1)
        # Official club match exists with multi-set score
        status, matches, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/matches", headers=admin
        )
        self.assertEqual(status, 200)
        self.assertEqual(matches["items"][0]["detailScore"], "2-0, 0-2, 2-0")
        self.assertEqual(matches["items"][0]["winnerTeam"], 1)


class LivePermissionsTests(LiveBase):
    def test_access_matrix_and_token_lifecycle(self):
        ctx = self.setup_match_live()
        club = ctx["club"]
        admin = ctx["admin"]
        tournament = ctx["tournament"]
        match = ctx["match"]
        live = ctx["live"]
        live_id = live["id"]
        ref = ctx["referee"]

        # Second match in same tournament with its own referee
        t3 = self.add_team(tournament["id"], admin, "Đội Ba")
        t4 = self.add_team(tournament["id"], admin, "Đội Bốn")
        match2 = self.add_match(tournament["id"], admin, t3["id"], t4["id"], roundName="Tranh ba")
        session2 = self.create_tournament_live(
            club["id"], admin, match2["id"], refereeName="Trọng tài Phụ"
        )
        ref2 = self.referee_headers(session2)
        live2_id = session2["live"]["id"]

        # Create an extra referee for live1 to test listing/revocation
        status, created_ref, _ = self.api(
            "POST",
            f"/api/live/{live_id}/referees",
            body={"name": "Trọng tài Dự Bị"},
            headers=admin,
        )
        self.assertEqual(status, 201, created_ref)
        self.assertTrue(created_ref["token"].startswith("ref_"))
        self.assertEqual(created_ref["refereeUrl"], f"/referee/{created_ref['token']}")
        extra_ref = {"X-Referee-Token": created_ref["token"]}

        view = self.view_headers(club)

        # Spectator (club view token) cannot edit
        status, body, _ = self.post_event(live_id, view, "increment", 1)
        self.assertEqual(status, 403, body)
        self.assertIn("Chỉ trọng tài", body["error"])

        # Anonymous cannot edit or view private session
        status, body, _ = self.post_event(live_id, {}, "increment", 1)
        self.assertEqual(status, 403, body)
        status, body, _ = self.api("GET", f"/api/live/{live_id}")
        self.assertEqual(status, 200, body)  # public_view defaults true
        status, body, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/live"
        )
        self.assertEqual(status, 401, body)

        # Referee of another match cannot edit or view this match
        status, body, _ = self.post_event(live_id, ref2, "increment", 1)
        self.assertEqual(status, 403, body)
        self.assertIn("không thuộc trận đấu này", body["error"])
        status, body, _ = self.api("GET", f"/api/live/{live_id}", headers=ref2)
        self.assertEqual(status, 403, body)
        status, body, _ = self.api(
            "GET", f"/api/live/{live_id}/referees", headers=ref2
        )
        self.assertEqual(status, 403, body)
        status, body, _ = self.api(
            "POST", f"/api/live/{live_id}/referees", body={"name": "X"}, headers=ref2
        )
        self.assertEqual(status, 403, body)
        status, body, _ = self.api(
            "PATCH", f"/api/live/{live_id}", body={"publicView": False}, headers=ref2
        )
        self.assertEqual(status, 403, body)
        status, body, _ = self.api(
            "POST", f"/api/live/{live_id}/finalize", body={"confirm": True}, headers=ref2
        )
        self.assertEqual(status, 403, body)

        # Admin of another club cannot edit
        other_club, other_admin = self.make_club(suffix="perm-other")
        status, body, _ = self.post_event(live_id, other_admin, "increment", 1)
        self.assertEqual(status, 403, body)

        # Referee of live2 can edit live2 only
        status, body, _ = self.post_event(live2_id, ref2, "increment", 2)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team2"], 1)

        # Referee /me works and is scoped
        status, me, _ = self.api("GET", "/api/live/referee/me", headers=ref)
        self.assertEqual(status, 200, me)
        self.assertEqual(me["id"], live_id)
        self.assertEqual(me["referee"]["name"], "Trọng tài Chính")
        self.assertEqual(me["score"]["team1"], 0)

        # Admin lists referees
        status, rows, _ = self.api("GET", f"/api/live/{live_id}/referees", headers=admin)
        self.assertEqual(status, 200, rows)
        self.assertEqual(len(rows), 2)
        self.assertFalse(any("token" in row for row in rows))

        # Revoke extra referee -> token rejected
        status, body, _ = self.api(
            "DELETE",
            f"/api/live/{live_id}/referees/{created_ref['id']}",
            headers=admin,
        )
        self.assertEqual(status, 200, body)
        status, body, _ = self.post_event(live_id, extra_ref, "increment", 1)
        self.assertEqual(status, 403, body)
        self.assertIn("thu hồi", body["error"])
        status, body, _ = self.api("GET", "/api/live/referee/me", headers=extra_ref)
        self.assertEqual(status, 403, body)

        # Finalize -> existing referee token expires
        status, body, _ = self.post_event(live_id, ref, "increment", 1, event_id="perm-pt")
        self.assertEqual(status, 200, body)
        status, fin, _ = self.api(
            "POST",
            f"/api/live/{live_id}/finalize",
            body={"confirm": True, "eventId": "fin-perm"},
            headers=admin,
        )
        self.assertEqual(status, 200, fin)
        self.assertEqual(fin["status"], "finalized")
        status, body, _ = self.post_event(live_id, ref, "increment", 1)
        self.assertEqual(status, 403, body)
        self.assertIn("hết hạn", body["error"])
        status, body, _ = self.api("GET", "/api/live/referee/me", headers=ref)
        self.assertEqual(status, 403, body)
        status, body, _ = self.api("GET", "/api/live/referee/me", headers=ref2)
        self.assertEqual(status, 200, body)  # other match still live

    def test_second_referee_locked_and_reports_current_holder(self):
        club, admin = self.make_club(suffix="lease01")
        session = self.create_club_live(club["id"], admin, refereeName="TT A")
        live_id = session["live"]["id"]
        ref_a = self.referee_headers(session)
        status, created, _ = self.api(
            "POST",
            f"/api/live/{live_id}/referees",
            body={"name": "TT B"},
            headers=admin,
        )
        self.assertEqual(status, 201, created)
        ref_b = {"X-Referee-Token": created["token"]}

        # A scores first -> holds lease
        status, body, _ = self.post_event(live_id, ref_a, "increment", 1, event_id="a1")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["controller"]["label"], "TT A")
        self.assertTrue(body["controller"]["active"])

        # B is blocked and sees who holds the match
        status, blocked, _ = self.post_event(live_id, ref_b, "increment", 2, event_id="b1")
        self.assertEqual(status, 409, blocked)
        self.assertIn("TT A", blocked["error"])
        self.assertIn("đang do", blocked["error"])
        status, blocked_claim, _ = self.api(
            "POST", f"/api/live/{live_id}/claim", headers=ref_b
        )
        self.assertEqual(status, 409, blocked_claim)
        self.assertIn("TT A", blocked_claim["error"])

        # B viewing snapshot converges with A
        status, snap_b, _ = self.api("GET", f"/api/live/{live_id}", headers=ref_b)
        status, snap_a, _ = self.api("GET", f"/api/live/{live_id}", headers=ref_a)
        self.assertEqual(status, 200)
        self.assertEqual(snap_b["score"], snap_a["score"])
        status, admin_snap, _ = self.api("GET", f"/api/live/{live_id}", headers=admin)
        self.assertEqual(admin_snap["score"], snap_a["score"])

        # Admin releases control -> B can score
        status, released, _ = self.api(
            "POST", f"/api/live/{live_id}/release", headers=admin
        )
        self.assertEqual(status, 200, released)
        self.assertIsNone(released["controller"])
        status, body, _ = self.post_event(live_id, ref_b, "increment", 2, event_id="b2")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["controller"]["label"], "TT B")
        self.assertEqual(body["score"]["team1"], 1)
        self.assertEqual(body["score"]["team2"], 1)

        # A is now locked naming B
        status, locked_a, _ = self.post_event(live_id, ref_a, "increment", 1, event_id="a2")
        self.assertEqual(status, 409, locked_a)
        self.assertIn("TT B", locked_a["error"])

        # Admin takes over by scoring; A blocked naming admin
        status, body, _ = self.post_event(live_id, admin, "increment", 1, event_id="adm1")
        self.assertEqual(status, 200, body)
        self.assertTrue(body["controller"]["isAdmin"])
        self.assertIn("Admin:", body["controller"]["label"])
        status, locked_a2, _ = self.post_event(live_id, ref_a, "increment", 1, event_id="a3")
        self.assertEqual(status, 409, locked_a2)
        self.assertIn("Admin", locked_a2["error"])
        # History contains all events from both actors in server order
        actions = [(h["actorName"], h["action"], h["side"]) for h in reversed(body["history"])]
        self.assertEqual(len(actions), 3)
        self.assertEqual(actions[0], ("TT A", "increment", 1))
        self.assertEqual(actions[1], ("TT B", "increment", 2))
        self.assertEqual(actions[2][0], "Admin: " + club["adminUsername"])

    def test_public_club_live_lists_allow_anonymous_and_private_block(self):
        club, admin = self.make_club(suffix="pubread")
        tournament = self.make_tournament(
            club["id"],
            admin,
            format="knockout",
            liveRules={
                "scoringMode": "points",
                "pointsToWin": 3,
                "winBy": 1,
                "setsToWin": 1,
                "cap": None,
            },
        )
        tid = tournament["id"]
        self.start_tournament(tid, admin)
        t1 = self.add_team(tid, admin, "Đội Công Khai A")
        t2 = self.add_team(tid, admin, "Đội Công Khai B")
        match = self.add_match(tid, admin, t1["id"], t2["id"])
        session = self.create_tournament_live(club["id"], admin, match["id"])
        live_id = session["live"]["id"]
        status, scored, _ = self.post_event(live_id, admin, "increment", 1, event_id="pub-1")
        self.assertEqual(status, 200, scored)
        self.assertEqual(scored["score"]["team1"], 1)

        # Private club: anonymous live list requests stay blocked.
        status, body, _ = self.api("GET", f"/api/clubs/{club['id']}/live")
        self.assertEqual(status, 401, body)
        status, body, _ = self.api("GET", f"/api/tournaments/{tid}/live")
        self.assertEqual(status, 401, body)

        # Public club: anonymous viewers get the persisted live match and score.
        status, updated, _ = self.api(
            "PUT", f"/api/clubs/{club['id']}", body={"isPublic": True}, headers=admin
        )
        self.assertEqual(status, 200, updated)
        status, club_live, _ = self.api("GET", f"/api/clubs/{club['id']}/live")
        self.assertEqual(status, 200, club_live)
        row = next(r for r in club_live["liveMatches"] if r["id"] == live_id)
        self.assertEqual(row["tournamentMatchId"], match["id"])
        self.assertEqual(row["score"]["team1"], 1)
        self.assertEqual(row["score"]["team2"], 0)
        status, tourney_live, _ = self.api("GET", f"/api/tournaments/{tid}/live")
        self.assertEqual(status, 200, tourney_live)
        self.assertIn(live_id, [r["id"] for r in tourney_live["liveMatches"]])

        # Turning the club private again closes anonymous live reads.
        status, updated, _ = self.api(
            "PUT", f"/api/clubs/{club['id']}", body={"isPublic": False}, headers=admin
        )
        self.assertEqual(status, 200, updated)
        status, body, _ = self.api("GET", f"/api/clubs/{club['id']}/live")
        self.assertEqual(status, 401, body)
        status, body, _ = self.api("GET", f"/api/tournaments/{tid}/live")
        self.assertEqual(status, 401, body)

    def test_public_toggle_cancel_and_lists(self):
        club, admin = self.make_club(suffix="public01")
        view = self.view_headers(club)
        session = self.create_club_live(club["id"], admin, refereeName="TT")
        live_id = session["live"]["id"]
        ref = self.referee_headers(session)

        # Anonymous viewer always sees the live score (read-only summary)
        status, anon, _ = self.api("GET", f"/api/live/{live_id}")
        self.assertEqual(status, 200)
        self.assertNotIn("history", anon)
        self.assertNotIn("referee", anon)
        status, public_list, _ = self.api("GET", "/api/public/live")
        self.assertEqual(status, 200)
        self.assertIn(live_id, [row["id"] for row in public_list["liveMatches"]])
        status, club_list, _ = self.api("GET", f"/api/clubs/{club['id']}/live", headers=view)
        self.assertEqual(status, 200)
        ids = [row["id"] for row in club_list["liveMatches"]]
        self.assertIn(live_id, ids)
        listed = next(row for row in club_list["liveMatches"] if row["id"] == live_id)
        self.assertNotIn("history", listed)

        # Turning off public view is rejected: live scores are always public
        status, locked, _ = self.api(
            "PATCH", f"/api/live/{live_id}", body={"publicView": False}, headers=admin
        )
        self.assertEqual(status, 400, locked)
        self.assertIn("công khai", locked["error"].lower())
        status, anon, _ = self.api("GET", f"/api/live/{live_id}")
        self.assertEqual(status, 200, anon)
        self.assertNotIn("history", anon)
        status, public_list, _ = self.api("GET", "/api/public/live")
        self.assertIn(live_id, [row["id"] for row in public_list["liveMatches"]])
        status, authed, _ = self.api("GET", f"/api/live/{live_id}", headers=view)
        self.assertEqual(status, 200, authed)
        self.assertGreaterEqual(len(authed["history"]), 0)

        # Cancel: not in active list, referee token invalid
        status, cancelled, _ = self.api(
            "POST", f"/api/live/{live_id}/cancel", headers=admin
        )
        self.assertEqual(status, 200, cancelled)
        self.assertEqual(cancelled["status"], "cancelled")
        status, club_list, _ = self.api("GET", f"/api/clubs/{club['id']}/live", headers=view)
        self.assertNotIn(live_id, [row["id"] for row in club_list["liveMatches"]])
        status, body, _ = self.post_event(live_id, ref, "increment", 1)
        self.assertEqual(status, 403, body)
        # Cancel cannot be repeated on finalized
        s2 = self.create_club_live(club["id"], admin)
        self.post_event(s2["live"]["id"], admin, "increment", 1)
        status, fin, _ = self.api(
            "POST",
            f"/api/live/{s2['live']['id']}/finalize",
            body={"confirm": True},
            headers=admin,
        )
        self.assertEqual(status, 200, fin)
        status, bad, _ = self.api(
            "POST", f"/api/live/{s2['live']['id']}/cancel", headers=admin
        )
        self.assertEqual(status, 400, bad)


class LiveFinalizeTests(LiveBase):
    def test_standings_unchanged_until_confirm_then_updated(self):
        club, admin = self.make_club(suffix="final01")
        tournament = self.make_tournament(
            club["id"],
            admin,
            format="group_stage_knockout",
            liveRules={
                "scoringMode": "points",
                "pointsToWin": 3,
                "winBy": 1,
                "setsToWin": 1,
                "cap": None,
            },
        )
        self.start_tournament(tournament["id"], admin)
        status, detail, _ = self.api(
            "GET", f"/api/tournaments/{tournament['id']}", headers=admin
        )
        group_id = detail["groups"][0]["id"]
        t1 = self.add_team(tournament["id"], admin, "Cặp Vàng", group_id=group_id)
        t2 = self.add_team(tournament["id"], admin, "Cặp Bạc", group_id=group_id)
        match = self.add_match(
            tournament["id"],
            admin,
            t1["id"],
            t2["id"],
            stage="group",
            roundName="Vòng bảng",
            groupId=group_id,
        )
        session = self.create_tournament_live(
            club["id"], admin, match["id"], refereeName="TT Sân 1"
        )
        live_id = session["live"]["id"]
        ref = self.referee_headers(session)
        self.assertEqual(session["live"]["rules"]["pointsToWin"], 3)

        status, body, _ = self.post_event(live_id, ref, "increment", 2)
        self.assertEqual(status, 200, body)
        for _ in range(3):
            status, body, _ = self.post_event(live_id, ref, "increment", 1)
            self.assertEqual(status, 200, body)
        self.assertTrue(body["evaluation"]["finishSuggested"])
        self.assertEqual(body["evaluation"]["suggestedWinnerSide"], 1)

        # Before confirmation: tournament standings untouched
        status, detail, _ = self.api(
            "GET", f"/api/tournaments/{tournament['id']}", headers=admin
        )
        live_match = next(m for m in detail["matches"] if m["id"] == match["id"])
        self.assertEqual(live_match["status"], "pending")
        self.assertEqual(live_match["score"], "Chưa đấu")
        team_rows = {t["id"]: t for t in detail["teams"]}
        self.assertEqual(team_rows[t1["id"]]["points"], 0)
        self.assertEqual(team_rows[t1["id"]]["matchesPlayed"], 0)
        self.assertEqual(team_rows[t2["id"]]["points"], 0)

        # Finalize without confirmation rejected, live score still live
        status, no_confirm, _ = self.api(
            "POST", f"/api/live/{live_id}/finalize", body={}, headers=ref
        )
        self.assertEqual(status, 400, no_confirm)
        status, blocked, _ = self.post_event(live_id, ref, "increment", 2)
        self.assertEqual(status, 400, blocked)
        self.assertIn("đủ điều kiện kết thúc", blocked["error"])
        status, snap, _ = self.api("GET", f"/api/live/{live_id}", headers=ref)
        self.assertEqual(status, 200, snap)
        self.assertEqual(snap["score"]["team1"], 3)
        self.assertEqual(snap["score"]["team2"], 1)

        # Confirm finalize
        status, finalized, _ = self.api(
            "POST",
            f"/api/live/{live_id}/finalize",
            body={"confirm": True, "eventId": "final-1"},
            headers=ref,
        )
        self.assertEqual(status, 200, finalized)
        self.assertEqual(finalized["status"], "finalized")
        self.assertFalse(finalized["alreadyFinalized"])
        self.assertEqual(finalized["finalScore"], "3-1")
        self.assertEqual(finalized["finalWinnerSide"], 1)
        self.assertEqual(finalized["team1Name"], "Cặp Vàng")
        self.assertEqual(finalized["team2Name"], "Cặp Bạc")
        self.assertEqual(finalized["history"][0]["action"], "finalize")

        # Idempotent retry
        status, again, _ = self.api(
            "POST",
            f"/api/live/{live_id}/finalize",
            body={"confirm": True, "eventId": "final-1"},
            headers=ref,
        )
        self.assertEqual(status, 200, again)
        self.assertTrue(again["alreadyFinalized"])

        # Official tournament result updated
        status, detail, _ = self.api(
            "GET", f"/api/tournaments/{tournament['id']}", headers=admin
        )
        live_match = next(m for m in detail["matches"] if m["id"] == match["id"])
        self.assertEqual(live_match["status"], "completed")
        self.assertEqual(live_match["score"], "3-1")
        self.assertEqual(live_match["winnerTeamId"], t1["id"])
        team_rows = {t["id"]: t for t in detail["teams"]}
        self.assertEqual(team_rows[t1["id"]]["points"], 3)
        self.assertEqual(team_rows[t1["id"]]["matchesWon"], 1)
        self.assertEqual(team_rows[t1["id"]]["matchesPlayed"], 1)
        self.assertEqual(team_rows[t2["id"]]["points"], 1)
        self.assertEqual(team_rows[t2["id"]]["matchesLost"], 1)
        self.assertEqual(team_rows[t1["id"]]["pointDifference"], 2)

        # Existing result-edit workflow still works and syncs final live score
        status, edited, _ = self.api(
            "PUT",
            f"/api/tournaments/{tournament['id']}/matches/{match['id']}",
            body={"score": "3-2", "winnerTeamId": t1["id"]},
            headers=admin,
        )
        self.assertEqual(status, 200, edited)
        self.assertEqual(edited["score"], "3-2")
        status, snap, _ = self.api("GET", f"/api/live/{live_id}", headers=admin)
        self.assertEqual(status, 200)
        self.assertEqual(snap["score"]["team1"], 3)
        self.assertEqual(snap["score"]["team2"], 2)

    def test_finalize_knockout_updates_champion_and_bracket(self):
        ctx = self.setup_match_live()
        admin = ctx["admin"]
        tournament = ctx["tournament"]
        match = ctx["match"]
        live_id = ctx["live"]["id"]
        ref = ctx["referee"]

        # Default badminton 21 points; use quick scoring by switching before points?
        # Session created from tournament default (21). Score to 21 for side 1.
        status, body, _ = self.post_event(live_id, ref, "increment", 2)
        self.assertEqual(status, 200, body)
        for _ in range(21):
            status, body, _ = self.post_event(live_id, ref, "increment", 1)
            self.assertEqual(status, 200, body)
        self.assertTrue(body["evaluation"]["finishSuggested"])
        status, finalized, _ = self.api(
            "POST",
            f"/api/live/{live_id}/finalize",
            body={"confirm": True},
            headers=ref,
        )
        self.assertEqual(status, 200, finalized)
        self.assertEqual(finalized["finalScore"], "21-1")

        status, detail, _ = self.api(
            "GET", f"/api/tournaments/{tournament['id']}", headers=admin
        )
        live_match = next(m for m in detail["matches"] if m["id"] == match["id"])
        self.assertEqual(live_match["status"], "completed")
        self.assertEqual(live_match["score"], "21-1")
        self.assertEqual(detail["tournament"]["championTeam"], "Đội Một")
        self.assertEqual(detail["tournament"]["runnerUpTeam"], "Đội Hai")
        self.assertEqual(detail["tournament"]["status"], "completed")

    def test_third_place_live_keeps_tournament_ongoing_and_locks_increments_after_cap(self):
        club, admin = self.make_club(suffix="thirdlive")
        tournament = self.make_tournament(
            club["id"],
            admin,
            format="knockout",
            groupCount=1,
            hasThirdPlaceMatch=True,
            liveRules={
                "scoringMode": "points",
                "pointsToWin": 5,
                "winBy": 2,
                "cap": 8,
                "setsToWin": 2,
            },
        )
        tid = tournament["id"]
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(status, 200, detail)
        group_id = detail["groups"][0]["id"]
        for name in ("A1", "A2", "A3", "A4"):
            self.add_team(tid, admin, name, group_id=group_id)
        self.start_tournament(tid, admin)
        status, schedule, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=admin
        )
        self.assertEqual(status, 200, schedule)
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        semis = sorted(
            (m for m in detail["matches"] if m["stage"] == "semi_final"),
            key=lambda m: m["orderIndex"],
        )
        for semi in semis:
            status, body, _ = self.api(
                "PUT",
                f"/api/tournaments/{tid}/matches/{semi['id']}",
                body={"score": "5-1,5-1", "winnerTeamId": semi["team1Id"]},
                headers=admin,
            )
            self.assertEqual(status, 200, body)
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        final = next(m for m in detail["matches"] if m["stage"] == "final")
        third = next(m for m in detail["matches"] if m["stage"] == "third_place")
        self.assertIsNotNone(final["team1Id"])
        self.assertIsNotNone(third["team1Id"])

        # Final completes before the third-place match is played/live.
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{final['id']}",
            body={"score": "5-1,5-1", "winnerTeamId": final["team1Id"]},
            headers=admin,
        )
        self.assertEqual(status, 200, body)
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(detail["tournament"]["status"], "ongoing")
        self.assertFalse(
            any(c["status"] == "completed" for c in detail["categories"])
        )

        session = self.create_tournament_live(
            club["id"], admin, third["id"], refereeName="TT Tranh Ba"
        )
        live_id = session["live"]["id"]
        ref = self.referee_headers(session)

        # Ván 1 reaches cap 8-7: ván is decided, +1 must be rejected.
        for _ in range(7):
            status, body, _ = self.post_event(live_id, ref, "increment", 1)
            self.assertEqual(status, 200, body)
            status, body, _ = self.post_event(live_id, ref, "increment", 2)
            self.assertEqual(status, 200, body)
        status, body, _ = self.post_event(live_id, ref, "increment", 1)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["team1"], 8)
        self.assertEqual(body["evaluation"]["periodWinnerSide"], 1)
        self.assertFalse(body["evaluation"]["finishSuggested"])
        status, blocked, _ = self.post_event(live_id, ref, "increment", 1)
        self.assertEqual(status, 400, blocked)
        self.assertIn("Ván hiện tại đã kết thúc", blocked["error"])
        status, blocked, _ = self.post_event(live_id, ref, "increment", 2)
        self.assertEqual(status, 400, blocked)

        status, body, _ = self.post_event(live_id, ref, "next_period")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"]["currentPeriod"], 1)
        for _ in range(7):
            status, body, _ = self.post_event(live_id, ref, "increment", 1)
            self.assertEqual(status, 200, body)
            status, body, _ = self.post_event(live_id, ref, "increment", 2)
            self.assertEqual(status, 200, body)
        status, body, _ = self.post_event(live_id, ref, "increment", 1)
        self.assertEqual(status, 200, body)
        self.assertTrue(body["evaluation"]["finishSuggested"])
        status, blocked, _ = self.post_event(live_id, ref, "increment", 1)
        self.assertEqual(status, 400, blocked)
        self.assertIn("đủ điều kiện kết thúc", blocked["error"])

        # Tournament still not completed while third-place match is live.
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(detail["tournament"]["status"], "ongoing")
        third_live_match = next(m for m in detail["matches"] if m["id"] == third["id"])
        self.assertNotEqual(third_live_match["status"], "completed")

        status, finalized, _ = self.api(
            "POST",
            f"/api/live/{live_id}/finalize",
            body={"confirm": True, "eventId": "third-fin"},
            headers=ref,
        )
        self.assertEqual(status, 200, finalized)
        self.assertEqual(finalized["finalScore"], "8-7, 8-7")

        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(detail["tournament"]["status"], "completed")
        names = {t["id"]: t["name"] for t in detail["teams"]}
        self.assertEqual(detail["tournament"]["thirdPlaceTeam"], names[third["team1Id"]])
        self.assertEqual(detail["tournament"]["championTeam"], names[final["team1Id"]])


class LiveClubMatchTests(LiveBase):
    def test_club_live_finalize_creates_match_stats_and_fund(self):
        club, admin = self.make_club(suffix="clubfinal")
        p1 = self.make_member(club["id"], admin, "Nguyễn Văn A")
        p2 = self.make_member(club["id"], admin, "Trần Văn B")
        p3 = self.make_member(club["id"], admin, "Lê Văn C")
        p4 = self.make_member(club["id"], admin, "Phạm Văn D")

        session = self.create_club_live(
            club["id"],
            admin,
            matchType="doubles",
            team1Player1Id=p1,
            team1Player2Id=p2,
            team2Player1Id=p3,
            team2Player2Id=p4,
            team1Name="A & B",
            team2Name="C & D",
            lossFeePerPlayer=25000,
            courtName="Sân 2",
            note="Trận test",
            refereeName="TT CLB",
            rules={"scoringMode": "points", "pointsToWin": 5, "winBy": 1, "setsToWin": 1},
        )
        live_id = session["live"]["id"]
        ref = self.referee_headers(session)
        self.assertEqual(session["live"]["team1Name"], "A & B")

        status, body, _ = self.post_event(live_id, ref, "increment", 2)
        self.assertEqual(status, 200, body)
        for _ in range(5):
            status, body, _ = self.post_event(live_id, ref, "increment", 1)
            self.assertEqual(status, 200, body)
        status, finalized, _ = self.api(
            "POST",
            f"/api/live/{live_id}/finalize",
            body={"confirm": True, "eventId": "club-fin"},
            headers=ref,
        )
        self.assertEqual(status, 200, finalized)
        self.assertEqual(finalized["finalScore"], "5-1")
        self.assertEqual(finalized["finalWinnerSide"], 1)
        self.assertIsNotNone(finalized["finalMatchId"])

        # Official match appears in club history with correct score/fund
        status, matches, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/matches", headers=admin
        )
        self.assertEqual(status, 200)
        self.assertEqual(matches["total"], 1)
        official = matches["items"][0]
        self.assertEqual(official["id"], finalized["finalMatchId"])
        self.assertEqual(official["detailScore"], "5-1")
        self.assertEqual(official["winnerTeam"], 1)
        self.assertEqual(official["team1Player1Id"], p1)
        self.assertEqual(official["team2Player2Id"], p4)
        self.assertEqual(official["lossFeePerPlayer"], 25000)
        self.assertEqual(official["totalFundCollected"], 50000)
        self.assertEqual(official["courtName"], "Sân 2")
        self.assertIn("trực tiếp", official["recordedBy"])

        # Member stats updated (winners A,B; losers C,D with fund fee)
        status, members, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/members", headers=admin
        )
        self.assertEqual(status, 200)
        rows = members if isinstance(members, list) else members.get("items", members)
        by_id = {m["id"]: m for m in rows}
        self.assertEqual(by_id[p1]["totalMatches"], 1)
        self.assertEqual(by_id[p1]["totalWins"], 1)
        self.assertEqual(by_id[p2]["totalMatches"], 1)
        self.assertEqual(by_id[p3]["totalLosses"], 1)
        self.assertEqual(by_id[p3]["totalFundContributed"], 25000)
        self.assertEqual(by_id[p4]["totalFundContributed"], 25000)

        # Fund report includes loss-fee income transaction
        status, report, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/fund-report", headers=admin
        )
        self.assertEqual(status, 200)
        tx = next(
            t for t in report["transactions"] if t["relatedMatchId"] == official["id"]
        )
        self.assertEqual(tx["amount"], 50000)
        self.assertEqual(tx["type"], "income_match_loss")
        self.assertIn("5-1", tx["description"])

    def test_existing_post_match_entry_still_works_without_referee(self):
        club, admin = self.make_club(suffix="noref01")
        p1 = self.make_member(club["id"], admin, "Một")
        p2 = self.make_member(club["id"], admin, "Hai")
        status, created, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/matches",
            body={
                "matchType": "singles",
                "team1Player1Id": p1,
                "team1Name": "Một",
                "team2Player1Id": p2,
                "team2Name": "Hai",
                "detailScore": "21-19",
                "winnerTeam": 1,
                "lossFeePerPlayer": 20000,
            },
            headers=admin,
        )
        self.assertEqual(status, 201, created)
        self.assertEqual(created["detailScore"], "21-19")
        self.assertEqual(created["totalFundCollected"], 20000)

    def test_club_live_validation_and_existing_session_reuse(self):
        club, admin = self.make_club(suffix="valid01")
        status, bad, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "club", "matchType": "triples"},
            headers=admin,
        )
        self.assertEqual(status, 400, bad)
        t = self.make_tournament(club["id"], admin)
        self.start_tournament(t["id"], admin)
        t1 = self.add_team(t["id"], admin, "X")
        t2 = self.add_team(t["id"], admin, "Y")
        match = self.add_match(t["id"], admin, t1["id"], t2["id"])
        first = self.create_tournament_live(
            club["id"], admin, match["id"], refereeName="TT 1"
        )
        self.assertFalse(first["existing"])
        second = self.create_tournament_live(club["id"], admin, match["id"])
        self.assertTrue(second["existing"])
        self.assertEqual(second["live"]["id"], first["live"]["id"])
        # Unstarted tournament cannot start live
        future = self.make_tournament(
            club["id"], admin, startDate="2030-01-01", endDate="2030-01-02"
        )
        f1 = self.add_team(future["id"], admin, "F1")
        f2 = self.add_team(future["id"], admin, "F2")
        fm = self.add_match(future["id"], admin, f1["id"], f2["id"])
        status, blocked, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": fm["id"]},
            headers=admin,
        )
        self.assertEqual(status, 400, blocked)
        self.assertIn("chưa bắt đầu", blocked["error"])


class LiveStreamTests(LiveBase):
    def _open_stream(self, path, headers):
        parsed = urlsplit(self.server.base + path)
        conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=8)
        conn.request("GET", parsed.path, headers=headers)
        response = conn.getresponse()
        return conn, response

    def _read_event(self, response):
        event = None
        data = None
        while True:
            line = response.readline()
            if not line:
                return event, data
            text = line.decode("utf-8").rstrip("\r\n")
            if text.startswith("event:"):
                event = text[6:].strip()
            elif text.startswith("data:"):
                data = json.loads(text[5:].strip())
            elif text == "":
                if event or data is not None:
                    return event, data

    def test_match_stream_snapshot_and_live_updates(self):
        club, admin = self.make_club(suffix="sse01")
        session = self.create_club_live(club["id"], admin, refereeName="TT SSE")
        live_id = session["live"]["id"]
        ref = self.referee_headers(session)
        stream_headers = {**ref, "Accept": "text/event-stream"}

        conn, response = self._open_stream(f"/api/live/{live_id}/stream", stream_headers)
        try:
            self.assertEqual(response.status, 200)
            self.assertIn("text/event-stream", response.getheader("Content-Type", ""))
            event, data = self._read_event(response)
            self.assertEqual(event, "snapshot")
            self.assertEqual(data["id"], live_id)
            self.assertEqual(data["score"]["team1"], 0)

            status, body, _ = self.post_event(live_id, ref, "increment", 1, event_id="sse-1")
            self.assertEqual(status, 200, body)
            event, data = self._read_event(response)
            self.assertEqual(event, "live_update")
            self.assertEqual(data["score"]["team1"], 1)
            self.assertEqual(data["history"][0]["eventId"], "sse-1")

            # Public anonymous stream also receives the update summary
            anon_conn, anon_resp = self._open_stream(
                f"/api/live/{live_id}/stream", {"Accept": "text/event-stream"}
            )
            try:
                self.assertEqual(anon_resp.status, 200)
                event, data = self._read_event(anon_resp)
                self.assertEqual(event, "snapshot")
                self.assertEqual(data["score"]["team1"], 1)
                self.assertNotIn("history", data)
                self.post_event(live_id, ref, "increment", 2, event_id="sse-2")
                event, data = self._read_event(anon_resp)
                self.assertEqual(event, "live_update")
                self.assertEqual(data["score"]["team2"], 1)
            finally:
                anon_conn.close()
        finally:
            conn.close()

    def test_club_scope_stream_and_public_access_revoked(self):
        club, admin = self.make_club(suffix="sse02")
        view = self.view_headers(club)
        session = self.create_club_live(club["id"], admin)
        live_id = session["live"]["id"]

        conn, response = self._open_stream(
            f"/api/clubs/{club['id']}/live/stream",
            {**view, "Accept": "text/event-stream"},
        )
        try:
            self.assertEqual(response.status, 200)
            event, data = self._read_event(response)
            self.assertEqual(event, "snapshot")
            self.assertIn(live_id, [row["id"] for row in data["liveMatches"]])
            self.post_event(live_id, admin, "increment", 1, event_id="scope-1")
            event, data = self._read_event(response)
            self.assertEqual(event, "live_update")
            self.assertEqual(data["id"], live_id)
            self.assertEqual(data["score"]["team1"], 1)
        finally:
            conn.close()

        # Public stream stays open even when admin tries to disable public view
        pub_conn, pub_resp = self._open_stream(
            f"/api/live/{live_id}/stream", {"Accept": "text/event-stream"}
        )
        try:
            self.assertEqual(pub_resp.status, 200)
            event, data = self._read_event(pub_resp)
            self.assertEqual(event, "snapshot")
            status, rejected, _ = self.api(
                "PATCH", f"/api/live/{live_id}", body={"publicView": False}, headers=admin
            )
            self.assertEqual(status, 400, rejected)
            self.post_event(live_id, admin, "increment", 2, event_id="scope-2")
            event, data = self._read_event(pub_resp)
            self.assertEqual(event, "live_update")
            self.assertEqual(data["score"]["team2"], 1)
            self.assertNotIn("history", data)
        finally:
            pub_conn.close()

        # Anonymous stream is allowed for spectators
        anon_conn, anon_resp = self._open_stream(
            f"/api/live/{live_id}/stream", {"Accept": "text/event-stream"}
        )
        try:
            self.assertEqual(anon_resp.status, 200)
            event, data = self._read_event(anon_resp)
            self.assertEqual(event, "snapshot")
            self.assertNotIn("history", data)
        finally:
            anon_conn.close()

    def test_referee_stream_expires_on_finalize(self):
        club, admin = self.make_club(suffix="sse03")
        session = self.create_club_live(
            club["id"], admin, refereeName="TT Expire",
            rules={"scoringMode": "points", "pointsToWin": 1, "winBy": 1, "setsToWin": 1},
        )
        live_id = session["live"]["id"]
        ref = self.referee_headers(session)
        conn, response = self._open_stream(
            f"/api/live/{live_id}/stream",
            {**ref, "Accept": "text/event-stream"},
        )
        try:
            self.assertEqual(response.status, 200)
            event, data = self._read_event(response)
            self.assertEqual(event, "snapshot")
            self.post_event(live_id, ref, "increment", 1, event_id="exp-1")
            event, data = self._read_event(response)
            self.assertEqual(event, "live_update")
            self.assertEqual(data["score"]["team1"], 1)
            status, fin, _ = self.api(
                "POST",
                f"/api/live/{live_id}/finalize",
                body={"confirm": True},
                headers=ref,
            )
            self.assertEqual(status, 200, fin)
            # Receive updates until stream closes with expired
            saw_expired = False
            for _ in range(4):
                event, data = self._read_event(response)
                if event == "expired":
                    saw_expired = True
                    break
            self.assertTrue(saw_expired)
        finally:
            conn.close()


class RefereeAccountFlowTests(LiveBase):
    def test_google_login_not_configured_is_explicit(self):
        status, body, _ = self.api(
            "POST", "/api/referee/google", body={"credential": "fake-token"}
        )
        self.assertEqual(status, 400, body)
        self.assertIn("chưa được cấu hình", body["error"].lower())
        status, cfg, _ = self.api("GET", "/api/public/config")
        self.assertEqual(status, 200, cfg)
        self.assertFalse(cfg.get("googleEnabled"))
        self.assertEqual(cfg.get("googleClientId"), "")

    def test_invite_register_login_scoring_finalize_and_revoke(self):
        club, admin = self.make_club(suffix="refacc01")
        tournament = self.make_tournament(
            club["id"],
            admin,
            format="round_robin",
            liveRules={
                "scoringMode": "points",
                "pointsToWin": 3,
                "winBy": 1,
                "setsToWin": 1,
                "cap": None,
            },
        )
        tid = tournament["id"]
        self.start_tournament(tid, admin)
        t1 = self.add_team(tid, admin, "Đội Ref A")
        t2 = self.add_team(tid, admin, "Đội Ref B")
        match = self.add_match(
            tid, admin, t1["id"], t2["id"], stage="group", roundName="Vòng bảng"
        )
        match2 = self.add_match(
            tid, admin, t1["id"], t2["id"], stage="group", roundName="Vòng bảng", orderIndex=1
        )

        # Invite does not exist yet
        status, invite, _ = self.api(
            "GET", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, invite)
        self.assertFalse(invite["active"])
        self.assertIsNone(invite["token"])
        self.assertEqual(invite["referees"], [])

        # Only club admin can create invite
        status, denied, _ = self.api("POST", f"/api/tournaments/{tid}/referee-invite")
        self.assertEqual(status, 403, denied)
        status, invite, _ = self.api(
            "POST", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, invite)
        self.assertTrue(invite["active"])
        token = invite["token"]
        self.assertTrue(token.startswith("inv."))
        self.assertEqual(invite["inviteUrl"], f"/referee/invite/{token}")

        # Public invite info (no secrets besides the invite token itself)
        status, info, _ = self.api("GET", f"/api/referee/invite/{token}")
        self.assertEqual(status, 200, info)
        self.assertEqual(info["tournamentId"], tid)
        self.assertEqual(info["tournamentName"], tournament["name"])
        self.assertFalse(info["googleEnabled"])

        # Register validation errors
        status, bad, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Trọng Tài A",
                "phone": "0912345678",
                "password": "123",
                "inviteToken": token,
            },
        )
        self.assertEqual(status, 400, bad)
        self.assertIn("mật khẩu", bad["error"].lower())
        status, bad_phone, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Trọng Tài A",
                "phone": "abc",
                "password": "Secret123",
                "inviteToken": token,
            },
        )
        self.assertEqual(status, 400, bad_phone)

        # Register + join tournament through invite
        status, reg, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Trọng Tài A",
                "phone": "0912345678",
                "password": "Secret123",
                "inviteToken": token,
            },
        )
        self.assertEqual(status, 201, reg)
        account_token = reg["token"]
        self.assertTrue(account_token.startswith("refacct."))
        self.assertEqual(reg["referee"]["fullName"], "Trọng Tài A")
        self.assertEqual(reg["referee"]["phone"], "0912345678")
        self.assertEqual(reg["joined"]["tournamentId"], tid)
        referee_headers = {"X-Referee-Session": account_token}

        # Duplicate phone rejected
        status, dup, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Trọng Tài A2",
                "phone": "+84912345678",
                "password": "Secret123",
                "inviteToken": token,
            },
        )
        self.assertEqual(status, 409, dup)

        # Wrong password rejected, right password logs in
        status, bad_login, _ = self.api(
            "POST",
            "/api/referee/login",
            body={"phone": "0912345678", "password": "wrong-pass"},
        )
        self.assertEqual(status, 401, bad_login)
        status, login, _ = self.api(
            "POST",
            "/api/referee/login",
            body={"phone": "0912345678", "password": "Secret123", "inviteToken": token},
        )
        self.assertEqual(status, 200, login)
        self.assertEqual(login["joined"]["tournamentId"], tid)

        # Admin sees the joined referee
        status, listing, _ = self.api(
            "GET", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, listing)
        self.assertEqual(len(listing["referees"]), 1)
        self.assertEqual(listing["referees"][0]["fullName"], "Trọng Tài A")
        account_id = listing["referees"][0]["refereeId"]

        # Referee portal data
        status, me, _ = self.api("GET", "/api/referee/me", headers=referee_headers)
        self.assertEqual(status, 200, me)
        self.assertIn(tid, [row["id"] for row in me["tournaments"]])
        status, workspace, _ = self.api(
            "GET", f"/api/referee/tournaments/{tid}", headers=referee_headers
        )
        self.assertEqual(status, 200, workspace)
        self.assertEqual(len(workspace["matches"]), 2)
        self.assertEqual(workspace["tournament"]["liveRules"]["pointsToWin"], 3)
        ws_initial = {row["id"]: row for row in workspace["matches"]}
        self.assertFalse(ws_initial[match["id"]]["assignedToMe"])
        self.assertIsNone(ws_initial[match["id"]]["assignedRefereeId"])
        self.assertFalse(ws_initial[match2["id"]]["assignedToMe"])

        # Joined referee is read-only until Admin assigns a specific match
        status, denied_unassigned, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": match["id"]},
            headers=referee_headers,
        )
        self.assertEqual(status, 403, denied_unassigned)
        self.assertIn("phân công", denied_unassigned["error"].lower())

        # An account registered without invite cannot access or start a match
        status, outsider, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Người Ngoài",
                "phone": "0987654321",
                "password": "Secret123",
            },
        )
        self.assertEqual(status, 201, outsider)
        outsider_headers = {"X-Referee-Session": outsider["token"]}
        status, forbidden, _ = self.api(
            "GET", f"/api/referee/tournaments/{tid}", headers=outsider_headers
        )
        self.assertEqual(status, 403, forbidden)
        status, forbidden_start, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": match["id"]},
            headers=outsider_headers,
        )
        self.assertEqual(status, 403, forbidden_start)
        self.assertIn("phân công", forbidden_start["error"].lower())

        # Admin cannot assign someone who has not joined the tournament
        status, not_member, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match['id']}/referee",
            body={"refereeId": outsider["referee"]["id"]},
            headers=admin,
        )
        self.assertEqual(status, 400, not_member)
        self.assertIn("chưa tham gia", not_member["error"].lower())

        # Referee cannot assign themselves; only Admin can
        status, not_admin, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match['id']}/referee",
            body={"refereeId": account_id},
            headers=referee_headers,
        )
        self.assertEqual(status, 403, not_admin)

        # Admin assigns this referee to the first match only
        status, assigned, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match['id']}/referee",
            body={"refereeId": account_id},
            headers=admin,
        )
        self.assertEqual(status, 200, assigned)
        self.assertEqual(assigned["matchId"], match["id"])
        self.assertEqual(assigned["refereeId"], account_id)
        self.assertEqual(assigned["refereeName"], "Trọng Tài A")

        status, detail_assigned, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(status, 200, detail_assigned)
        detail_rows = {row["id"]: row for row in detail_assigned["matches"]}
        self.assertEqual(detail_rows[match["id"]]["assignedRefereeId"], account_id)
        self.assertEqual(detail_rows[match["id"]]["assignedRefereeName"], "Trọng Tài A")
        self.assertIsNone(detail_rows[match2["id"]]["assignedRefereeId"])

        status, workspace_assigned, _ = self.api(
            "GET", f"/api/referee/tournaments/{tid}", headers=referee_headers
        )
        self.assertEqual(status, 200, workspace_assigned)
        ws_assigned = {row["id"]: row for row in workspace_assigned["matches"]}
        self.assertTrue(ws_assigned[match["id"]]["assignedToMe"])
        self.assertEqual(ws_assigned[match["id"]]["assignedRefereeName"], "Trọng Tài A")
        self.assertFalse(ws_assigned[match2["id"]]["assignedToMe"])

        # Referee starts the assigned match; rules come from tournament config, not payload
        status, created, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={
                "kind": "tournament",
                "tournamentMatchId": match["id"],
                "rules": {"preset": "tennis"},
            },
            headers=referee_headers,
        )
        self.assertEqual(status, 201, created)
        live = created["live"]
        live_id = live["id"]
        self.assertEqual(live["rules"]["pointsToWin"], 3)
        self.assertNotEqual(live["rules"]["preset"], "tennis")
        self.assertTrue(live["publicView"])

        # Spectator can view always and PATCH rules on tournament live is rejected
        status, anon, _ = self.api("GET", f"/api/live/{live_id}")
        self.assertEqual(status, 200, anon)
        self.assertNotIn("history", anon)
        self.assertNotIn("referee", anon)
        status, rules_locked, _ = self.api(
            "PATCH",
            f"/api/live/{live_id}",
            body={"rules": {"preset": "football"}},
            headers=admin,
        )
        self.assertEqual(status, 400, rules_locked)
        self.assertIn("cấu hình giải", rules_locked["error"].lower())

        # Score with referee account and finish the match
        status, scored, _ = self.post_event(
            live_id, referee_headers, "increment", 1, event_id="acc-1"
        )
        self.assertEqual(status, 200, scored)
        self.assertEqual(scored["controller"]["accountId"], account_id)
        self.assertFalse(scored["controller"]["isAdmin"])
        self.assertEqual(scored["controller"]["label"], "Trọng Tài A")
        self.assertEqual(scored["history"][0]["actorName"], "Trọng Tài A")
        for event_id in ("acc-2", "acc-3"):
            status, scored, _ = self.post_event(
                live_id, referee_headers, "increment", 1, event_id=event_id
            )
            self.assertEqual(status, 200, scored)
        self.assertTrue(scored["evaluation"]["finishSuggested"])
        status, finalized, _ = self.api(
            "POST",
            f"/api/live/{live_id}/finalize",
            body={"confirm": True, "eventId": "acc-fin"},
            headers=referee_headers,
        )
        self.assertEqual(status, 200, finalized)
        self.assertEqual(finalized["status"], "finalized")
        self.assertEqual(finalized["score"]["team1"], 3)

        # Official match result updated on the tournament
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(status, 200, detail)
        updated_match = next(row for row in detail["matches"] if row["id"] == match["id"])
        self.assertEqual(updated_match["status"], "completed")

        # Rotate link: old token invalid, new token valid
        status, rotated, _ = self.api(
            "POST", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, rotated)
        new_token = rotated["token"]
        self.assertNotEqual(new_token, token)
        status, old_info, _ = self.api("GET", f"/api/referee/invite/{token}")
        self.assertEqual(status, 404, old_info)
        status, new_info, _ = self.api("GET", f"/api/referee/invite/{new_token}")
        self.assertEqual(status, 200, new_info)

        # Revoke invite link
        status, revoked, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, revoked)
        self.assertFalse(revoked["active"])
        status, gone, _ = self.api("GET", f"/api/referee/invite/{new_token}")
        self.assertEqual(status, 404, gone)
        status, self_login, _ = self.api(
            "POST",
            "/api/referee/login",
            body={
                "phone": "0912345678",
                "password": "Secret123",
                "inviteToken": new_token,
            },
        )
        self.assertEqual(status, 404, self_login)

        # Second match is still not assigned to the referee
        status, denied_second, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": match2["id"]},
            headers=referee_headers,
        )
        self.assertEqual(status, 403, denied_second)
        self.assertIn("phân công", denied_second["error"].lower())

        # Admin assigns, unassigns and re-assigns the second match
        status, assign2, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match2['id']}/referee",
            body={"refereeId": account_id},
            headers=admin,
        )
        self.assertEqual(status, 200, assign2)
        status, cleared, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match2['id']}/referee",
            body={"refereeId": None},
            headers=admin,
        )
        self.assertEqual(status, 200, cleared)
        self.assertIsNone(cleared["refereeId"])
        status, denied_cleared, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": match2["id"]},
            headers=referee_headers,
        )
        self.assertEqual(status, 403, denied_cleared)
        status, reassign2, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match2['id']}/referee",
            body={"refereeId": account_id},
            headers=admin,
        )
        self.assertEqual(status, 200, reassign2)

        # Start second match, then remove referee: control cleared and access revoked
        status, created2, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": match2["id"]},
            headers=referee_headers,
        )
        self.assertEqual(status, 201, created2)
        live2_id = created2["live"]["id"]
        status, scored2, _ = self.post_event(
            live2_id, referee_headers, "increment", 2, event_id="acc2-1"
        )
        self.assertEqual(status, 200, scored2)
        status, removed, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/referees/{account_id}", headers=admin
        )
        self.assertEqual(status, 200, removed)
        status, detail_removed, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(status, 200, detail_removed)
        removed_row = next(row for row in detail_removed["matches"] if row["id"] == match2["id"])
        self.assertIsNone(removed_row["assignedRefereeId"])
        self.assertIsNone(removed_row["assignedRefereeName"])
        status, denied_view, _ = self.api(
            "GET", f"/api/referee/tournaments/{tid}", headers=referee_headers
        )
        self.assertEqual(status, 403, denied_view)
        status, denied_score, _ = self.post_event(
            live2_id, referee_headers, "increment", 2, event_id="acc2-2"
        )
        self.assertEqual(status, 403, denied_score)
        status, me_after, _ = self.api("GET", "/api/referee/me", headers=referee_headers)
        self.assertEqual(status, 200, me_after)
        self.assertNotIn(tid, [row["id"] for row in me_after["tournaments"]])

    def test_referee_club_view_bypass_ends_with_tournament(self):
        club, admin = self.make_club(suffix="refbypass01")
        other_club, _ = self.make_club(suffix="refbypass02")
        tournament = self.make_tournament(club["id"], admin, format="round_robin")
        tid = tournament["id"]
        status, invite, _ = self.api(
            "POST", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, invite)

        # Anonymous / unrelated referee account cannot obtain a club-view token
        status, anon, _ = self.api(
            "POST", f"/api/clubs/{club['id']}/verify-referee-view"
        )
        self.assertEqual(status, 401, anon)
        status, outsider, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Người Ngoài Bypass",
                "phone": "0902223344",
                "password": "Secret123",
            },
        )
        self.assertEqual(status, 201, outsider)
        outsider_headers = {"X-Referee-Session": outsider["token"]}
        status, denied_outsider, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/verify-referee-view",
            headers=outsider_headers,
        )
        self.assertEqual(status, 403, denied_outsider)

        status, reg, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Trọng Tài Bypass",
                "phone": "0902223355",
                "password": "Secret123",
                "inviteToken": invite["token"],
            },
        )
        self.assertEqual(status, 201, reg)
        referee_id = reg["referee"]["id"]
        referee_headers = {"X-Referee-Session": reg["token"]}

        # Joined referee views club data without entering the club view password
        status, bypass, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/verify-referee-view",
            headers=referee_headers,
        )
        self.assertEqual(status, 200, bypass)
        bypass_view = {"X-View-Token": bypass["viewToken"]}
        status, tournaments, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/tournaments", headers=bypass_view
        )
        self.assertEqual(status, 200, tournaments)
        status, members, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/members", headers=bypass_view
        )
        self.assertEqual(status, 200, members)
        # Token is scoped to the club where the referee is a member
        status, cross_club, _ = self.api(
            "GET", f"/api/clubs/{other_club['id']}/tournaments", headers=bypass_view
        )
        self.assertEqual(status, 403, cross_club)

        # Finishing the tournament ends the stored bypass immediately
        status, podium, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/podium",
            body={"status": "completed"},
            headers=admin,
        )
        self.assertEqual(status, 200, podium)
        status, expired, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/tournaments", headers=bypass_view
        )
        self.assertEqual(status, 401, expired)
        self.assertIn("trọng tài", expired["error"].lower())
        status, denied_completed, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/verify-referee-view",
            headers=referee_headers,
        )
        self.assertEqual(status, 403, denied_completed)

        # A new active tournament restores the bypass until the referee is removed
        tournament2 = self.make_tournament(club["id"], admin, format="round_robin")
        tid2 = tournament2["id"]
        status, invite2, _ = self.api(
            "POST", f"/api/tournaments/{tid2}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, invite2)
        status, login, _ = self.api(
            "POST",
            "/api/referee/login",
            body={
                "phone": "0902223355",
                "password": "Secret123",
                "inviteToken": invite2["token"],
            },
        )
        self.assertEqual(status, 200, login)
        status, bypass2, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/verify-referee-view",
            headers=referee_headers,
        )
        self.assertEqual(status, 200, bypass2)
        bypass_view2 = {"X-View-Token": bypass2["viewToken"]}
        status, removed, _ = self.api(
            "DELETE", f"/api/tournaments/{tid2}/referees/{referee_id}", headers=admin
        )
        self.assertEqual(status, 200, removed)
        status, revoked, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/tournaments", headers=bypass_view2
        )
        self.assertEqual(status, 401, revoked)
        status, denied_removed, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/verify-referee-view",
            headers=referee_headers,
        )
        self.assertEqual(status, 403, denied_removed)

    def test_revoked_account_session_rejected(self):
        status, body, _ = self.api(
            "GET", "/api/referee/me", headers={"X-Referee-Session": "refacct.invalid.sig"}
        )
        self.assertEqual(status, 401, body)


if __name__ == "__main__":
    unittest.main()
