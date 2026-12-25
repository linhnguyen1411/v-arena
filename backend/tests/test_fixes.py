"""Regression tests for the test-report fixes (P0/P1).

Runs real uvicorn subprocesses against temporary SQLite databases with stdlib unittest.
All credentials in this file are throwaway test values.
"""

from __future__ import annotations

import json
import os
import sqlite3
import unittest
import uuid
from datetime import datetime, timedelta, timezone

from tests.test_satellite import AppServer, http_request

SUPER_USER = "test-super"
SUPER_PASS = "TestSuperPass2026x"


class FixServer:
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


class FixBase(unittest.TestCase):
    server: AppServer

    @classmethod
    def setUpClass(cls):
        cls.server = FixServer.start_server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def api(self, method, path, body=None, headers=None):
        return http_request(method, self.server.base + path, body=body, headers=headers)

    def create_club(self, suffix=None, **overrides):
        suffix = suffix or uuid.uuid4().hex[:8]
        payload = {
            "name": f"CLB Test {suffix}",
            "slug": f"clb-test-{suffix}",
            "adminUsername": f"admin_{suffix}",
            "adminPassword": "AdminPass!2026",
            "viewPassword": "ViewPass!2026",
            "phone": "0900000001",
            "description": "CLB kiểm thử",
            "location": "TP.HCM",
            "sport": "Cầu lông",
            "region": "TP. Hồ Chí Minh",
        }
        payload.update(overrides)
        status, body, _ = self.api("POST", "/api/clubs", body=payload)
        self.assertEqual(status, 201, body)
        return body

    def admin_headers(self, club, username=None, password="AdminPass!2026"):
        status, body, _ = self.api(
            "POST",
            "/api/clubs/login",
            body={"username": username or club["club"]["adminUsername"], "password": password},
        )
        self.assertEqual(status, 200, body)
        return {"X-Club-Token": body["adminToken"]}, body

    def create_tournament(self, club_id, headers, **overrides):
        payload = {
            "name": "Giải test " + uuid.uuid4().hex[:6],
            "description": "test",
            "format": "group_stage_knockout",
            "matchType": "doubles",
            "startDate": "2026-01-01",
            "endDate": "2026-01-02",
            "groupCount": 2,
        }
        payload.update(overrides)
        status, body, _ = self.api(
            "POST", f"/api/clubs/{club_id}/tournaments", body=payload, headers=headers
        )
        self.assertEqual(status, 201, body)
        return body


class AuthAndPublicTests(FixBase):
    def test_01_public_club_fields_and_stats(self):
        club = self.create_club(suffix="public01")
        status, clubs, _ = self.api("GET", "/api/clubs")
        self.assertEqual(status, 200)
        target = next(c for c in clubs if c["id"] == club["club"]["id"])
        self.assertEqual(target.get("phone"), "0900000001")
        self.assertNotIn("adminUsername", target)
        self.assertEqual(target["sport"], "Cầu lông")
        self.assertEqual(target["region"], "TP. Hồ Chí Minh")

        status, stats, _ = self.api("GET", "/api/public/stats")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(stats["clubCount"], 1)
        self.assertIn("memberCount", stats)
        self.assertIn("totalFundCollected", stats)

        status, cfg, _ = self.api("GET", "/api/public/config")
        self.assertEqual(status, 200)
        self.assertEqual(cfg["maxTournamentGroups"], 8)

    def test_02_sensitive_endpoints_require_auth(self):
        club = self.create_club(suffix="auth02")
        club_id = club["club"]["id"]
        headers, _ = self.admin_headers(club)
        tournament = self.create_tournament(club_id, headers, groupCount=1)
        tid = tournament["id"]

        for path in (
            f"/api/clubs/{club_id}/members",
            f"/api/clubs/{club_id}/matches",
            f"/api/clubs/{club_id}/fund-report",
            f"/api/clubs/{club_id}/tournaments",
            f"/api/tournaments/{tid}",
        ):
            status, body, _ = self.api("GET", path)
            self.assertEqual(status, 401, (path, body))

        # View token only works for its own club.
        status, body, _ = self.api(
            "POST",
            f"/api/clubs/{club_id}/verify-view",
            body={"password": "ViewPass!2026"},
        )
        self.assertEqual(status, 200, body)
        view_headers = {"X-View-Token": body["viewToken"]}
        status, _, _ = self.api("GET", f"/api/clubs/{club_id}/members", headers=view_headers)
        self.assertEqual(status, 200)

        other = self.create_club(suffix="auth02b")
        status, body, _ = self.api(
            "POST",
            f"/api/clubs/{other['club']['id']}/verify-view",
            body={"password": "ViewPass!2026"},
        )
        self.assertEqual(status, 200, body)
        status, err, _ = self.api(
            "GET",
            f"/api/clubs/{club_id}/members",
            headers={"X-View-Token": body["viewToken"]},
        )
        self.assertEqual(status, 403, err)

        # Admin token grants access to its own club.
        status, data, _ = self.api("GET", f"/api/clubs/{club_id}/members", headers=headers)
        self.assertEqual(status, 200, data)

    def test_03_duplicate_slug_rejected(self):
        club = self.create_club(suffix="dupe03")
        status, body, _ = self.api(
            "POST",
            "/api/clubs",
            body={
                "name": "Trùng slug",
                "slug": club["club"]["slug"],
                "adminUsername": "admin_dupe03b",
                "adminPassword": "AdminPass!2026",
                "viewPassword": "ViewPass!2026",
                "phone": "0900000002",
            },
        )
        self.assertEqual(status, 400, body)
        self.assertIn("Slug", body["error"])


class SuperAdminTests(FixBase):
    def test_01_super_login_access_audit_and_shared_fields(self):
        status, body, _ = self.api(
            "POST", "/api/super/login", body={"username": SUPER_USER, "password": SUPER_PASS}
        )
        self.assertEqual(status, 200, body)
        super_headers = {"X-Super-Token": body["superToken"]}

        club = self.create_club(suffix="super01")
        club_id = club["club"]["id"]

        # Super admin can read club workspace without club credentials.
        status, members, _ = self.api(
            "GET", f"/api/clubs/{club_id}/members", headers=super_headers
        )
        self.assertEqual(status, 200, members)

        status, body, _ = self.api(
            "POST",
            f"/api/super/clubs/{club_id}/access-log",
            body={"mode": "view"},
            headers=super_headers,
        )
        self.assertEqual(status, 200, body)

        status, logs, _ = self.api("GET", "/api/super/audit-logs", headers=super_headers)
        self.assertEqual(status, 200, logs)
        actions = {entry["action"] for entry in logs}
        self.assertIn("super_login", actions)
        self.assertIn("super_view_club", actions)

        # Super-admin club creation uses same schema (sport/region/slug).
        suffix = uuid.uuid4().hex[:8]
        status, created, _ = self.api(
            "POST",
            "/api/super/clubs",
            body={
                "name": "CLB Super Tạo",
                "slug": f"super-created-{suffix}",
                "adminUsername": f"super_created_{suffix}",
                "adminPassword": "AdminPass!2026",
                "viewPassword": "ViewPass!2026",
                "phone": "0900000003",
                "sport": "Pickleball",
                "region": "Đà Nẵng",
            },
            headers=super_headers,
        )
        self.assertEqual(status, 201, created)
        self.assertEqual(created["sport"], "Pickleball")
        self.assertEqual(created["region"], "Đà Nẵng")


class SuperAdminFailFastTests(unittest.TestCase):
    def _assert_start_fails(self, overrides, needle):
        server = AppServer({"VARENA_ENV": "production", **overrides})
        try:
            with self.assertRaises(RuntimeError) as ctx:
                server.start()
            self.assertIn(needle, str(ctx.exception))
        finally:
            server.stop()

    def test_missing_credentials_fail(self):
        self._assert_start_fails(
            {"SUPER_ADMIN_USERNAME": "", "SUPER_ADMIN_PASSWORD": ""}, "SUPER_ADMIN"
        )

    def test_weak_credentials_fail(self):
        self._assert_start_fails(
            {"SUPER_ADMIN_USERNAME": "root", "SUPER_ADMIN_PASSWORD": "root12345"},
            "SUPER_ADMIN_PASSWORD",
        )


class TournamentRulesTests(FixBase):
    def setUp(self):
        self.club = self.create_club(suffix="tourn" + uuid.uuid4().hex[:4])
        self.club_id = self.club["club"]["id"]
        self.headers, _ = self.admin_headers(self.club)

    def test_future_tournament_not_ongoing_until_start(self):
        future = self.create_tournament(
            self.club_id, self.headers, startDate="2099-01-01", endDate="2099-01-05"
        )
        self.assertEqual(future["status"], "scheduled")
        status, body, _ = self.api(
            "POST", f"/api/tournaments/{future['id']}/start", headers=self.headers
        )
        self.assertEqual(status, 400, body)
        self.assertIn("chưa đến ngày bắt đầu", body["error"])

        today = self.create_tournament(
            self.club_id, self.headers, startDate="2026-01-01", endDate="2026-01-02"
        )
        self.assertEqual(today["status"], "scheduled")
        status, body, _ = self.api(
            "POST", f"/api/tournaments/{today['id']}/start", headers=self.headers
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["status"], "ongoing")

    def test_group_limit_is_configurable_and_communicated(self):
        status, body, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/tournaments",
            body={"name": "Quá bảng", "groupCount": 9},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("tối đa", body["error"])

        ok = self.create_tournament(self.club_id, self.headers, groupCount=5)
        self.assertEqual(ok["id"] > 0, True)

        custom = FixServer.start_server(VARENA_MAX_TOURNAMENT_GROUPS="12")
        try:
            suffix = uuid.uuid4().hex[:8]
            status, club_body, _ = http_request(
                "POST",
                custom.base + "/api/clubs",
                body={
                    "name": "CLB Custom Max",
                    "slug": f"custom-max-{suffix}",
                    "adminUsername": f"admin_custom_{suffix}",
                    "adminPassword": "AdminPass!2026",
                    "viewPassword": "ViewPass!2026",
                    "phone": "0900000004",
                },
            )
            self.assertEqual(status, 201, club_body)
            status, login_body, _ = http_request(
                "POST",
                custom.base + "/api/clubs/login",
                body={
                    "username": f"admin_custom_{suffix}",
                    "password": "AdminPass!2026",
                },
            )
            self.assertEqual(status, 200, login_body)
            status, body, _ = http_request(
                "POST",
                custom.base + f"/api/clubs/{club_body['club']['id']}/tournaments",
                body={"name": "Bảng 10", "groupCount": 10},
                headers={"X-Club-Token": login_body["adminToken"]},
            )
            self.assertEqual(status, 201, body)
        finally:
            custom.stop()

    def test_admin_can_edit_tournament_and_validation(self):
        tournament = self.create_tournament(self.club_id, self.headers, groupCount=1)
        tid = tournament["id"]
        updates = {
            "name": "Giải đã chỉnh sửa",
            "description": "Mô tả mới",
            "sport": "Pickleball",
            "format": "round_robin",
            "matchType": "singles",
            "prizePool": "Cúp mới",
            "rulesNote": "Quy định mới",
            "startDate": "2026-03-01",
            "endDate": "2026-03-03",
        }
        status, body, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body=updates, headers=self.headers
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["name"], "Giải đã chỉnh sửa")
        self.assertEqual(body["sport"], "Pickleball")
        self.assertEqual(body["format"], "round_robin")
        self.assertEqual(body["matchType"], "singles")
        self.assertEqual(body["prizePool"], "Cúp mới")
        self.assertEqual(body["rulesNote"], "Quy định mới")
        self.assertEqual(body["startDate"], "2026-03-01")
        self.assertEqual(body["endDate"], "2026-03-03")

        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        self.assertEqual(status, 200, detail)
        self.assertEqual(detail["tournament"]["name"], "Giải đã chỉnh sửa")

        # Unauthenticated and non-admin requests are rejected.
        status, _, _ = self.api("PUT", f"/api/tournaments/{tid}", body=updates)
        self.assertEqual(status, 403)
        status, body, _ = self.api(
            "POST", f"/api/clubs/{self.club_id}/verify-view", body={"password": "ViewPass!2026"}
        )
        self.assertEqual(status, 200, body)
        status, _, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body=updates,
            headers={"X-View-Token": body["viewToken"]},
        )
        self.assertEqual(status, 403)

        other = self.create_club(suffix="tourn" + uuid.uuid4().hex[:4])
        other_headers, _ = self.admin_headers(other)
        status, _, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body=updates, headers=other_headers
        )
        self.assertEqual(status, 403)

        # Validation errors.
        status, body, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body={"name": "  "}, headers=self.headers
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body={"startDate": "2026-03-05", "endDate": "2026-03-01"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body={"format": "invalid"}, headers=self.headers
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body={"startDate": "01/03/2026"}, headers=self.headers
        )
        self.assertEqual(status, 400, body)

    def test_admin_can_edit_reset_and_delete_tournament_match(self):
        tournament = self.create_tournament(self.club_id, self.headers, groupCount=2)
        tid = tournament["id"]
        status, started, _ = self.api(
            "POST", f"/api/tournaments/{tid}/start", headers=self.headers
        )
        self.assertEqual(status, 200, started)
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        self.assertEqual(status, 200, detail)
        group_a = detail["groups"][0]["id"]
        group_b = detail["groups"][1]["id"]

        member_ids = []
        for name in ("Nguyễn Văn A", "Trần Văn B", "Lê Văn C", "Phạm Văn D"):
            status, member, _ = self.api(
                "POST",
                f"/api/clubs/{self.club_id}/members",
                body={"name": name},
                headers=self.headers,
            )
            self.assertEqual(status, 201, member)
            member_ids.append(member["id"])

        status, team1, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "A / B",
                "groupId": group_a,
                "player1Id": member_ids[0],
                "player2Id": member_ids[1],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, team1)
        status, team2, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "C / D",
                "groupId": group_a,
                "player1Id": member_ids[2],
                "player2Id": member_ids[3],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, team2)
        status, team3, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "E / F",
                "groupId": group_b,
                "player1Name": "Võ Văn E",
                "player2Name": "Đỗ Văn F",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, team3)

        status, match, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "groupId": group_a,
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": team1["id"],
                "team2Id": team2["id"],
                "scheduledAt": "19:30 Thứ Bảy",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, match)
        mid = match["id"]

        def team_by_id():
            _, body, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
            return {t["id"]: t for t in body["teams"]}

        def members_by_id():
            status_m, body, _ = self.api(
                "GET", f"/api/clubs/{self.club_id}/members", headers=self.headers
            )
            self.assertEqual(status_m, 200, body)
            return {m["id"]: m for m in body}

        # Record a result, then overwrite it with the opposite winner.
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"score": "21-15", "winnerTeamId": team1["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["status"], "completed")
        teams = team_by_id()
        self.assertEqual(teams[team1["id"]]["points"], 3)
        self.assertEqual(teams[team2["id"]]["points"], 0)
        members = members_by_id()
        self.assertEqual(members[member_ids[0]]["totalWins"], 1)
        self.assertEqual(members[member_ids[2]]["totalLosses"], 1)

        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"score": "18-21", "winnerTeamId": team2["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"], "18-21")
        teams = team_by_id()
        self.assertEqual(teams[team2["id"]]["points"], 3)
        self.assertEqual(teams[team1["id"]]["points"], 0)
        members = members_by_id()
        self.assertEqual(members[member_ids[2]]["totalWins"], 1)
        self.assertEqual(members[member_ids[0]]["totalWins"], 0)
        self.assertEqual(members[member_ids[0]]["totalLosses"], 1)

        # Edit schedule details; changing teams resets the result.
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={
                "stage": "group",
                "roundName": "Vòng bảng - Sửa",
                "groupId": group_b,
                "team1Id": team1["id"],
                "team2Id": team3["id"],
                "scheduledAt": "20:00 Thứ Bảy",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["roundName"], "Vòng bảng - Sửa")
        self.assertEqual(body["groupId"], group_b)
        self.assertEqual(body["scheduledAt"], "20:00 Thứ Bảy")
        self.assertEqual(body["status"], "pending")
        self.assertEqual(body["score"], "Chưa đấu")
        self.assertIsNone(body["winnerTeamId"])
        teams = team_by_id()
        self.assertTrue(all(t["points"] == 0 for t in teams.values()))
        members = members_by_id()
        self.assertTrue(all(m["totalMatches"] == 0 for m in members.values()))

        # Edit schedule without changing teams keeps the result.
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"score": "21-10", "winnerTeamId": team1["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 200, body)
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"scheduledAt": "21:00 Chủ Nhật", "roundName": "Vòng bảng"},
            headers=self.headers,
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["status"], "completed")
        self.assertEqual(body["winnerTeamId"], team1["id"])
        self.assertEqual(body["score"], "21-10")

        # Reset result.
        status, body, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/matches/{mid}/result", headers=self.headers
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["status"], "pending")
        self.assertEqual(body["score"], "Chưa đấu")
        self.assertIsNone(body["winnerTeamId"])
        teams = team_by_id()
        self.assertTrue(all(t["points"] == 0 for t in teams.values()))
        members = members_by_id()
        self.assertTrue(all(m["totalMatches"] == 0 for m in members.values()))

        # Validation errors.
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"team1Id": team1["id"], "team2Id": team1["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"stage": "invalid"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"groupId": 999999},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"score": "21-10", "winnerTeamId": team2["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"score": "  "},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)

        # Permissions: no token, view token, and another club's admin are rejected.
        payload = {"scheduledAt": "22:00"}
        status, _, _ = self.api(
            "PUT", f"/api/tournaments/{tid}/matches/{mid}", body=payload
        )
        self.assertEqual(status, 403)
        status, view_body, _ = self.api(
            "POST", f"/api/clubs/{self.club_id}/verify-view", body={"password": "ViewPass!2026"}
        )
        self.assertEqual(status, 200, view_body)
        view_headers = {"X-View-Token": view_body["viewToken"]}
        for method, path, body in (
            ("PUT", f"/api/tournaments/{tid}/matches/{mid}", payload),
            ("DELETE", f"/api/tournaments/{tid}/matches/{mid}/result", None),
            ("DELETE", f"/api/tournaments/{tid}/matches/{mid}", None),
        ):
            status, _, _ = self.api(method, path, body=body, headers=view_headers)
            self.assertEqual(status, 403, (method, path))
        other = self.create_club(suffix="tourn" + uuid.uuid4().hex[:4])
        other_headers, _ = self.admin_headers(other)
        for method, path, body in (
            ("PUT", f"/api/tournaments/{tid}/matches/{mid}", payload),
            ("DELETE", f"/api/tournaments/{tid}/matches/{mid}/result", None),
            ("DELETE", f"/api/tournaments/{tid}/matches/{mid}", None),
        ):
            status, _, _ = self.api(method, path, body=body, headers=other_headers)
            self.assertEqual(status, 403, (method, path))

        # Unknown match returns 404.
        for method, path, body in (
            ("PUT", f"/api/tournaments/{tid}/matches/999999", payload),
            ("DELETE", f"/api/tournaments/{tid}/matches/999999/result", None),
            ("DELETE", f"/api/tournaments/{tid}/matches/999999", None),
        ):
            status, _, _ = self.api(method, path, body=body, headers=self.headers)
            self.assertEqual(status, 404, (method, path))

        # Delete the match.
        status, body, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/matches/{mid}", headers=self.headers
        )
        self.assertEqual(status, 204, body)
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        self.assertEqual(status, 200, detail)
        self.assertEqual(len(detail["matches"]), 0)
        status, _, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/matches/{mid}", headers=self.headers
        )
        self.assertEqual(status, 404)

    def test_pending_team_rules_and_scheduling(self):
        tournament = self.create_tournament(self.club_id, self.headers, groupCount=1)
        tid = tournament["id"]
        status, detail, _ = self.api(
            "GET", f"/api/tournaments/{tid}", headers=self.headers
        )
        self.assertEqual(status, 200, detail)
        group_id = detail["groups"][0]["id"]

        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={"name": "Đội chỉ có tên", "groupId": group_id},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("chờ bổ sung", body["error"].lower())

        status, pending, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={"name": "Đội chờ bổ sung", "groupId": group_id, "isPending": True},
            headers=self.headers,
        )
        self.assertEqual(status, 201, pending)
        self.assertTrue(pending["isPending"])

        status, team1, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "A / B",
                "groupId": group_id,
                "player1Name": "Nguyễn Văn A",
                "player2Name": "Trần Văn B",
                "level": "A-B",
                "gender": "male",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, team1)
        status, team2, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "C / D",
                "groupId": group_id,
                "player1Name": "Lê Văn C",
                "player2Name": "Phạm Văn D",
                "level": "B-C",
                "gender": "male",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, team2)
        status, team3, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "E / F",
                "groupId": group_id,
                "player1Name": "Võ Văn E",
                "player2Name": "Đỗ Văn F",
                "level": "C-D",
                "gender": "male",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, team3)

        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={"groupId": group_id, "team1Id": pending["id"], "team2Id": team1["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)

        status, body, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["created"], 4)
        self.assertIn("chờ bổ sung", body["message"])
        self.assertIn("bỏ qua 1 đội", body["message"])

        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        self.assertTrue(all(m["team1Id"] != pending["id"] and m["team2Id"] != pending["id"] for m in detail["matches"]))
        finals = [m for m in detail["matches"] if m["stage"] == "final"]
        self.assertEqual(len(finals), 1)
        self.assertIsNone(finals[0]["team1Id"])
        self.assertIsNone(finals[0]["team2Id"])

    def _import_text(self):
        male_levels = ["A"] * 5 + ["B"] * 9 + ["C"] * 5 + ["D"] * 6
        female_levels = ["A"] * 5 + ["B"] * 9 + ["C"] * 5 + ["D"] * 6
        lines = ["Tên,Trình độ,Giới tính"]
        index = 0
        for level in male_levels:
            index += 1
            lines.append(f"VĐV Nam {index:02d},{level},Nam")
        index = 0
        for level in female_levels:
            index += 1
            lines.append(f"VĐV Nữ {index:02d},{level},Nữ")
        return "\n".join(lines), male_levels + female_levels

    def test_bulk_import_preview_save_and_knockout_wording(self):
        tournament = self.create_tournament(self.club_id, self.headers, groupCount=4)
        tid = tournament["id"]
        content, _ = self._import_text()

        status, preview, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/preview",
            body={"filename": "players.csv", "text": content, "groupCount": 4},
            headers=self.headers,
        )
        self.assertEqual(status, 200, preview)

        # BOM-prefixed header (common with Excel CSV exports) should also parse.
        status, preview_bom, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/preview",
            body={"filename": "players.csv", "text": "\ufeff" + content, "groupCount": 4},
            headers=self.headers,
        )
        self.assertEqual(status, 200, preview_bom)
        self.assertEqual(preview_bom["teamCount"], 25)
        self.assertEqual(preview["totalPlayers"], 50)
        self.assertEqual(preview["teamCount"], 25)
        self.assertEqual(preview["pendingTeamCount"], 0)
        self.assertEqual(preview["levelSummary"], {"A": 10, "B": 18, "C": 10, "D": 12})
        self.assertEqual(preview["groupCount"], 4)
        sizes = sorted(len(group["teams"]) for group in preview["groups"])
        self.assertEqual(sizes, [6, 6, 6, 7])
        for group in preview["groups"]:
            for team in group["teams"]:
                self.assertIsNotNone(team["player1"])
                self.assertIsNotNone(team["player2"])
                self.assertFalse(team["isPending"])

        # Preview must not persist anything yet.
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        self.assertEqual(len(detail["teams"]), 0)

        save_payload = {
            "groups": [
                {
                    "name": group["name"],
                    "teams": [
                        {
                            "name": team["name"],
                            "level": team["level"],
                            "gender": team["gender"],
                            "isPending": team["isPending"],
                            "player1": team["player1"],
                            "player2": team["player2"],
                        }
                        for team in group["teams"]
                    ],
                }
                for group in preview["groups"]
            ]
        }
        status, saved, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/save",
            body=save_payload,
            headers=self.headers,
        )
        self.assertEqual(status, 201, saved)
        self.assertEqual(saved["createdTeams"], 25)
        self.assertEqual(saved["createdGroups"], 4)

        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        self.assertEqual(len(detail["teams"]), 25)
        self.assertTrue(all(not team["isPending"] for team in detail["teams"]))

        status, schedule, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 200, schedule)
        self.assertEqual(schedule["created"], 73)
        self.assertIn("tứ kết", schedule["message"])
        self.assertNotIn("bán kết", schedule["message"])
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        qf = [m for m in detail["matches"] if m["stage"] == "quarter_final"]
        sf = [m for m in detail["matches"] if m["stage"] == "semi_final"]
        finals = [m for m in detail["matches"] if m["stage"] == "final"]
        self.assertEqual([len(qf), len(sf), len(finals)], [4, 2, 1])
        self.assertTrue(
            all(
                m["team1Id"] is None and m["team2Id"] is None
                for m in qf + sf + finals
            )
        )

        # Invalid level/gender rows give clear row-level errors.
        status, bad, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/preview",
            body={"text": "Tên,Trình độ,Giới tính\nNguyễn X,E,Nam\nTrần Y,A,Unknown"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, bad)
        self.assertIn("Dòng 2", bad["error"])
        self.assertIn("Dòng 3", bad["error"])

    def test_import_xlsx_upload(self):
        import base64
        import io
        import zipfile

        tournament = self.create_tournament(self.club_id, self.headers, groupCount=1)
        rows = [
            ("Tên", "Trình độ", "Giới tính"),
            ("An", "A", "Nam"),
            ("Bình", "D", "Nam"),
            ("Cường", "B", "Nam"),
        ]
        sheet_rows = []
        for r_index, row in enumerate(rows, start=1):
            cells = []
            for c_index, value in enumerate(row):
                col = chr(ord("A") + c_index)
                cells.append(f'<c r="{col}{r_index}" t="inlineStr"><is><t>{value}</t></is></c>')
            sheet_rows.append(f'<row r="{r_index}">{"".join(cells)}</row>')
        sheet_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f'<sheetData>{"".join(sheet_rows)}</sheetData></worksheet>'
        )
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("[Content_Types].xml", "<Types/>")
            archive.writestr("xl/worksheets/sheet1.xml", sheet_xml)
        encoded = base64.b64encode(buffer.getvalue()).decode("ascii")

        status, preview, _ = self.api(
            "POST",
            f"/api/tournaments/{tournament['id']}/import/preview",
            body={"filename": "players.xlsx", "base64Content": encoded, "groupCount": 1},
            headers=self.headers,
        )
        self.assertEqual(status, 200, preview)
        self.assertEqual(preview["totalPlayers"], 3)
        self.assertEqual(preview["teamCount"], 2)
        self.assertEqual(preview["pendingTeamCount"], 1)

    def test_import_template_download_and_existing_groups_mode(self):
        import io
        import urllib.request
        import zipfile

        tournament = self.create_tournament(self.club_id, self.headers, groupCount=2)
        tid = tournament["id"]

        request = urllib.request.Request(
            self.server.base + f"/api/tournaments/{tid}/import/template",
            headers=self.headers,
        )
        with urllib.request.urlopen(request, timeout=6) as response:
            raw = response.read()
            self.assertEqual(response.status, 200)
            self.assertIn(
                "spreadsheetml.sheet",
                response.headers.get("Content-Type", ""),
            )
            self.assertIn("varena-mau-nhap-vdv.xlsx", response.headers.get("Content-Disposition", ""))
        self.assertTrue(raw.startswith(b"PK"))
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            sheet_xml = archive.read("xl/worksheets/sheet1.xml").decode("utf-8")
            self.assertIn("Tên VĐV", sheet_xml)
            self.assertIn("Trình độ", sheet_xml)
            self.assertIn("Giới tính", sheet_xml)
            self.assertIn("Bảng", sheet_xml)
            self.assertIn("xl/worksheets/sheet2.xml", archive.namelist())

        # The downloaded template parses as an xlsx with no data rows yet.
        status, empty_preview, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/preview",
            body={
                "filename": "varena-mau-nhap-vdv.xlsx",
                "base64Content": "data:application/octet-stream;base64," + __import__("base64").b64encode(raw).decode("ascii"),
                "mode": "auto",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 400, empty_preview)
        self.assertIn("Cần ít nhất 2 VĐV", empty_preview["error"])

        existing_text = "\n".join(
            [
                "Tên VĐV,Trình độ,Giới tính,SĐT,Bảng",
                "A1,A,Nam,0900000001,A",
                "A2,B,Nam,,A",
                "C1,C,Nữ,,a",
                "B1,A,Nam,,b",
                "B2,B,Nam,,Bảng B",
                "C2,C,Nữ,,B",
            ]
        )
        status, preview, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/preview",
            body={"filename": "players.csv", "text": existing_text, "mode": "existing"},
            headers=self.headers,
        )
        self.assertEqual(status, 200, preview)
        self.assertEqual(preview["mode"], "existing")
        self.assertEqual(preview["totalPlayers"], 6)
        self.assertEqual(preview["groups"][0]["name"], "Bảng A")
        self.assertEqual(preview["groups"][1]["name"], "Bảng B")
        # Each group has 3 players -> 1 paired team + 1 pending team.
        for group in preview["groups"]:
            self.assertEqual(len(group["teams"]), 2)
            self.assertEqual(sum(1 for team in group["teams"] if team["isPending"]), 1)
        for team in preview["groups"][0]["teams"]:
            names = [team["player1"]["name"], team["player2"]["name"] if team["player2"] else ""]
            self.assertTrue(all(name[0] in ("A", "C") for name in names if name))
        for team in preview["groups"][1]["teams"]:
            names = [team["player1"]["name"], team["player2"]["name"] if team["player2"] else ""]
            self.assertTrue(all(name[0] in ("B", "C") for name in names if name))

        status, missing_col, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/preview",
            body={
                "text": "Tên VĐV,Trình độ,Giới tính\nAn,A,Nam\nBình,B,Nam",
                "mode": "existing",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 400, missing_col)
        self.assertIn("cột 'Bảng'", missing_col["error"])

        status, missing_value, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/preview",
            body={
                "text": "Tên VĐV,Trình độ,Giới tính,Bảng\nAn,A,Nam,A\nBình,B,Nam,",
                "mode": "existing",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 400, missing_value)
        self.assertIn("Dòng 3", missing_value["error"])
        self.assertIn("thiếu Bảng", missing_value["error"])

        status, bad_mode, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/import/preview",
            body={"text": existing_text, "mode": "something-else"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, bad_mode)
        self.assertIn("Chế độ nhập", bad_mode["error"])


class MatchAndQrTests(FixBase):
    def setUp(self):
        self.club = self.create_club(suffix="match" + uuid.uuid4().hex[:4])
        self.club_id = self.club["club"]["id"]
        self.headers, _ = self.admin_headers(self.club)

    def test_match_list_envelope_counts_and_missing_fund(self):
        status, match, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/matches",
            body={
                "matchType": "doubles",
                "team1Name": "Đội 1",
                "team2Name": "Đội 2",
                "detailScore": "21-15",
                "winnerTeam": 1,
                "lossFeePerPlayer": 20000,
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, match)
        self.assertEqual(match["totalFundCollected"], 40000)

        status, data, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/matches", headers=self.headers
        )
        self.assertEqual(status, 200, data)
        self.assertEqual(data["total"], 1)
        self.assertEqual(data["incompleteCount"], 0)
        self.assertEqual(data["page"], 1)
        self.assertEqual(len(data["items"]), 1)
        self.assertEqual(data["items"][0]["expectedFund"], 40000)
        self.assertEqual(data["items"][0]["missingFund"], 0)

        # Simulate legacy/incomplete record in the temporary test DB only.
        conn = sqlite3.connect(self.server.db_path, timeout=5)
        try:
            conn.execute("UPDATE matches SET total_fund_collected = 0 WHERE id = ?", (match["id"],))
            conn.commit()
        finally:
            conn.close()

        status, data, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/matches", headers=self.headers
        )
        self.assertEqual(data["incompleteCount"], 1)
        self.assertEqual(data["items"][0]["missingFund"], 40000)

    def test_join_token_expiry_revocation(self):
        status, created, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/join-tokens",
            body={"ttlMinutes": 30},
            headers=self.headers,
        )
        self.assertEqual(status, 201, created)
        token = created["token"]
        self.assertGreater(len(token), 16)

        status, verified, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/verify-join-token",
            body={"token": token},
        )
        self.assertEqual(status, 200, verified)
        view_headers = {"X-View-Token": verified["viewToken"]}
        status, _, _ = self.api("GET", f"/api/clubs/{self.club_id}/members", headers=view_headers)
        self.assertEqual(status, 200)

        status, listed, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/join-tokens", headers=self.headers
        )
        self.assertEqual(status, 200, listed)
        self.assertTrue(any(item["id"] == created["id"] and item["active"] for item in listed))
        self.assertNotIn("token", listed[0])

        status, body, _ = self.api(
            "DELETE",
            f"/api/clubs/{self.club_id}/join-tokens/{created['id']}",
            headers=self.headers,
        )
        self.assertEqual(status, 200, body)

        status, err, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/members", headers=view_headers
        )
        self.assertEqual(status, 401, err)
        status, err, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/verify-join-token",
            body={"token": token},
        )
        self.assertEqual(status, 401, err)


class TournamentLifecycleFixesTests(FixBase):
    def setUp(self):
        self.club = self.create_club(suffix="life" + uuid.uuid4().hex[:4])
        self.club_id = self.club["club"]["id"]
        self.headers, _ = self.admin_headers(self.club)

    def _detail(self, tid):
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        self.assertEqual(status, 200, detail)
        return detail

    def _start(self, tid):
        status, body, _ = self.api(
            "POST", f"/api/tournaments/{tid}/start", headers=self.headers
        )
        self.assertEqual(status, 200, body)
        return body

    def _add_guest_team(self, tid, group_id, name):
        status, team, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": name,
                "groupId": group_id,
                "player1Name": f"{name} 1",
                "player2Name": f"{name} 2",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, team)
        return team

    def _add_group_match(self, tid, group_id, team1_id, team2_id):
        status, match, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "groupId": group_id,
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": team1_id,
                "team2Id": team2_id,
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, match)
        return match

    def _score(self, tid, mid, score, winner_id=None):
        payload = {"score": score}
        if winner_id is not None:
            payload["winnerTeamId"] = winner_id
        return self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body=payload,
            headers=self.headers,
        )

    def test_score_validation_winner_mismatch_and_scheduled_lock(self):
        today = "2026-01-01"
        tournament = self.create_tournament(
            self.club_id,
            self.headers,
            name="Giải kiểm tra tỉ số",
            groupCount=1,
            startDate=today,
            endDate="2026-01-02",
            prizePool="",
            rulesNote="",
        )
        self.assertEqual(tournament["prizePool"], "")
        self.assertEqual(tournament["rulesNote"], "")
        self.assertEqual(tournament["status"], "scheduled")
        tid = tournament["id"]
        detail = self._detail(tid)
        group_a = detail["groups"][0]["id"]
        team1 = self._add_guest_team(tid, group_a, "Đội 1")
        team2 = self._add_guest_team(tid, group_a, "Đội 2")
        match = self._add_group_match(tid, group_a, team1["id"], team2["id"])
        mid = match["id"]

        # Scoring is blocked before the tournament starts with a clear reason.
        status, body, _ = self._score(tid, mid, "21-15", team1["id"])
        self.assertEqual(status, 400, body)
        self.assertIn("chưa bắt đầu", body["error"])
        self._start(tid)

        # Draw and missing-winner produce distinct messages.
        status, body, _ = self._score(tid, mid, "21-21", team1["id"])
        self.assertEqual(status, 400, body)
        self.assertIn("Tỉ số hòa không hợp lệ", body["error"])

        status, body, _ = self._score(tid, mid, "21-15")
        self.assertEqual(status, 400, body)
        self.assertIn("Vui lòng chọn đội thắng", body["error"])

        # Winner selection that contradicts the score is rejected, not overwritten.
        status, body, _ = self._score(tid, mid, "10-21", team1["id"])
        self.assertEqual(status, 400, body)
        self.assertIn("Đội thắng không khớp với tỉ số", body["error"])
        status, body, _ = self._score(tid, mid, "21-15", team2["id"])
        self.assertEqual(status, 400, body)
        self.assertIn("Đội thắng không khớp với tỉ số", body["error"])

        status, body, _ = self._score(tid, mid, "   ", team1["id"])
        self.assertEqual(status, 400, body)
        self.assertIn("Vui lòng nhập tỉ số", body["error"])

        detail = self._detail(tid)
        stored = next(m for m in detail["matches"] if m["id"] == mid)
        self.assertEqual(stored["status"], "pending")
        self.assertEqual(stored["score"], "Chưa đấu")
        self.assertIsNone(stored["winnerTeamId"])

        status, body, _ = self._score(tid, mid, "21-15", team1["id"])
        self.assertEqual(status, 200, body)
        self.assertEqual(body["winnerTeamId"], team1["id"])
        self.assertEqual(body["score"], "21-15")

        # Clearing prize/rules on update persists empty strings.
        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body={"prizePool": "   ", "rulesNote": "   "},
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["prizePool"], "")
        self.assertEqual(updated["rulesNote"], "")

    def test_auto_advance_setting_controls_group_stage_fill_and_preserves_placeholder_schedule(self):
        tournament = self.create_tournament(
            self.club_id,
            self.headers,
            name="Giải 2 bảng tắt tự động",
            groupCount=2,
            autoAdvanceKnockout=False,
        )
        self.assertFalse(tournament["autoAdvanceKnockout"])
        tid = tournament["id"]
        detail = self._detail(tid)
        group_a = detail["groups"][0]["id"]
        group_b = detail["groups"][1]["id"]
        a1 = self._add_guest_team(tid, group_a, "A1")
        a2 = self._add_guest_team(tid, group_a, "A2")
        b1 = self._add_guest_team(tid, group_b, "B1")
        b2 = self._add_guest_team(tid, group_b, "B2")
        self._start(tid)

        status, schedule, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 200, schedule)
        self.assertEqual(schedule["created"], 5)
        self.assertIn("tự xếp cặp", schedule["message"])
        detail = self._detail(tid)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        final = next(m for m in detail["matches"] if m["stage"] == "final")
        self.assertEqual(len(semis), 2)
        self.assertTrue(all(m["team1Id"] is None and m["team2Id"] is None for m in semis))

        # A scheduled time on a placeholder survives auto-filling later.
        status, updated_slot, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{semis[0]['id']}",
            body={"scheduledAt": "19:00"},
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated_slot)
        self.assertEqual(updated_slot["scheduledAt"], "19:00")

        match_a = next(m for m in detail["matches"] if m["groupId"] == group_a)
        match_b = next(m for m in detail["matches"] if m["groupId"] == group_b)
        status, body, _ = self._score(tid, match_a["id"], "21-15", a1["id"])
        self.assertEqual(status, 200, body)
        status, body, _ = self._score(tid, match_b["id"], "21-11", b1["id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        final = next(m for m in detail["matches"] if m["stage"] == "final")
        self.assertTrue(all(m["team1Id"] is None and m["team2Id"] is None for m in semis))
        self.assertIsNone(final["team1Id"])

        # Turning the setting back on fills the cross-group semifinal pairings.
        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body={"autoAdvanceKnockout": True},
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertTrue(updated["autoAdvanceKnockout"])
        detail = self._detail(tid)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        self.assertEqual(semis[0]["team1Id"], a1["id"])
        self.assertEqual(semis[0]["team2Id"], b2["id"])
        self.assertEqual(semis[1]["team1Id"], b1["id"])
        self.assertEqual(semis[1]["team2Id"], a2["id"])
        self.assertEqual(semis[0]["scheduledAt"], "19:00")
        final = next(m for m in detail["matches"] if m["stage"] == "final")
        self.assertIsNone(final["team1Id"])
        self.assertIsNone(final["team2Id"])

    def test_knockout_auto_schedule_creates_bracket_through_final(self):
        tournament = self.create_tournament(
            self.club_id,
            self.headers,
            name="Giải knockout xếp sẵn chung kết",
            format="knockout",
            groupCount=1,
        )
        tid = tournament["id"]
        detail = self._detail(tid)
        group_id = detail["groups"][0]["id"]
        for name in ("K1", "K2", "K3", "K4"):
            self._add_guest_team(tid, group_id, name)
        self._start(tid)
        status, schedule, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 200, schedule)
        self.assertEqual(schedule["created"], 3)
        detail = self._detail(tid)
        semis = [m for m in detail["matches"] if m["stage"] == "semi_final"]
        finals = [m for m in detail["matches"] if m["stage"] == "final"]
        self.assertEqual(len(semis), 2)
        self.assertEqual(len(finals), 1)
        self.assertTrue(all(m["team1Id"] is not None and m["team2Id"] is not None for m in semis))
        self.assertIsNone(finals[0]["team1Id"])
        self.assertIsNone(finals[0]["team2Id"])

        # Re-running auto-schedule must not duplicate placeholders.
        status, repeat, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 200, repeat)
        self.assertEqual(repeat["created"], 0)
        detail = self._detail(tid)
        self.assertEqual(len(detail["matches"]), 3)

    def test_lifecycle_auto_advance_standings_status_and_completed_locks(self):
        tournament = self.create_tournament(
            self.club_id,
            self.headers,
            name="Giải 2 bảng tự động",
            groupCount=2,
        )
        tid = tournament["id"]
        detail = self._detail(tid)
        group_a = detail["groups"][0]["id"]
        group_b = detail["groups"][1]["id"]
        a1 = self._add_guest_team(tid, group_a, "A1")
        a2 = self._add_guest_team(tid, group_a, "A2")
        b1 = self._add_guest_team(tid, group_b, "B1")
        b2 = self._add_guest_team(tid, group_b, "B2")
        self._start(tid)

        status, schedule, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 200, schedule)
        self.assertEqual(schedule["created"], 5)
        detail = self._detail(tid)
        self.assertEqual(len(detail["matches"]), 5)
        match_a = next(m for m in detail["matches"] if m["groupId"] == group_a)
        match_b = next(m for m in detail["matches"] if m["groupId"] == group_b)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        finals = [m for m in detail["matches"] if m["stage"] == "final"]
        self.assertEqual(len(semis), 2)
        self.assertEqual(len(finals), 1)
        self.assertTrue(all(m["team1Id"] is None and m["team2Id"] is None for m in semis + finals))

        # First group only: no team is filled into the semifinal placeholders yet.
        status, body, _ = self._score(tid, match_a["id"], "21-15", a1["id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        self.assertEqual(len(semis), 2)
        self.assertTrue(all(m["team1Id"] is None and m["team2Id"] is None for m in semis))
        teams = {t["id"]: t for t in detail["teams"]}
        self.assertEqual(teams[a1["id"]]["pointDifference"], 6)
        self.assertEqual(teams[a2["id"]]["pointDifference"], -6)
        self.assertEqual(teams[a1["id"]]["points"], 3)
        self.assertEqual(teams[a2["id"]]["points"], 0)

        # Group B completes -> both semifinal placeholders are filled with cross pairings.
        status, body, _ = self._score(tid, match_b["id"], "21-11", b1["id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        self.assertEqual(len(semis), 2)
        finals = [m for m in detail["matches"] if m["stage"] == "final"]
        self.assertEqual(len(finals), 1)
        self.assertIsNone(finals[0]["team1Id"])
        self.assertIsNone(finals[0]["team2Id"])
        self.assertEqual(semis[0]["team1Id"], a1["id"])
        self.assertEqual(semis[0]["team2Id"], b2["id"])
        self.assertEqual(semis[1]["team1Id"], b1["id"])
        self.assertEqual(semis[1]["team2Id"], a2["id"])
        teams = {t["id"]: t for t in detail["teams"]}
        self.assertEqual(teams[b1["id"]]["pointDifference"], 10)
        self.assertEqual(teams[b2["id"]]["pointDifference"], -10)

        # Editing a group result re-ranks and updates the semifinal pairings.
        status, body, _ = self._score(tid, match_b["id"], "18-21", b2["id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        self.assertEqual(semis[0]["team2Id"], b1["id"])
        self.assertEqual(semis[1]["team1Id"], b2["id"])
        self.assertEqual(semis[0]["status"], "pending")

        # Restore original ranking, then complete both semifinals.
        status, body, _ = self._score(tid, match_b["id"], "21-11", b1["id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        status, body, _ = self._score(tid, semis[0]["id"], "21-10", semis[0]["team1Id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        finals = [m for m in detail["matches"] if m["stage"] == "final"]
        self.assertEqual(len(finals), 1)
        self.assertEqual(finals[0]["team1Id"], a1["id"])
        self.assertIsNone(finals[0]["team2Id"])

        status, body, _ = self._score(tid, semis[1]["id"], "21-12", semis[1]["team1Id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        finals = [m for m in detail["matches"] if m["stage"] == "final"]
        self.assertEqual(len(finals), 1)
        final = finals[0]
        self.assertEqual(final["team1Id"], a1["id"])
        self.assertEqual(final["team2Id"], b1["id"])

        # Final completion transitions the tournament to completed + champion.
        status, body, _ = self._score(tid, final["id"], "21-18", final["team1Id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        self.assertEqual(detail["tournament"]["status"], "completed")
        self.assertEqual(detail["tournament"]["championTeam"], "A1")
        self.assertEqual(detail["tournament"]["runnerUpTeam"], "B1")
        status, list_body, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/tournaments", headers=self.headers
        )
        self.assertEqual(status, 200, list_body)
        self.assertEqual(next(t for t in list_body if t["id"] == tid)["status"], "completed")

        # Completed tournaments allow editing descriptive info but lock result-affecting fields.
        status, body, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body={"name": "Đổi tên"}, headers=self.headers
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(body["name"], "Đổi tên")
        status, body, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body={"groupCount": 1}, headers=self.headers
        )
        self.assertEqual(status, 400, body)
        self.assertIn("đã kết thúc", body["error"])
        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "groupId": group_a,
                "stage": "group",
                "roundName": "Bù",
                "team1Id": a1["id"],
                "team2Id": a2["id"],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("đã kết thúc", body["error"])
        status, body, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{final['id']}",
            body={"scheduledAt": "20:00"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("chỉ có thể sửa tỉ số", body["error"])
        status, body, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/matches/{final['id']}", headers=self.headers
        )
        self.assertEqual(status, 400, body)
        status, body, _ = self.api(
            "DELETE",
            f"/api/tournaments/{tid}/matches/{final['id']}/result",
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)

        status, body, _ = self._score(tid, final["id"], "15-21", b1["id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        self.assertEqual(detail["tournament"]["status"], "completed")
        self.assertEqual(detail["tournament"]["championTeam"], "B1")
        self.assertEqual(detail["tournament"]["runnerUpTeam"], "A1")

    def test_group_count_edit_validation_and_delete_tournament(self):
        duplicate_name = "Giải trùng tên"
        t1 = self.create_tournament(
            self.club_id, self.headers, name=duplicate_name, groupCount=2
        )
        t2 = self.create_tournament(
            self.club_id, self.headers, name=duplicate_name, groupCount=2
        )
        tid = t1["id"]

        status, body, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body={"groupCount": 3}, headers=self.headers
        )
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        self.assertEqual([g["name"] for g in detail["groups"]], ["Bảng A", "Bảng B", "Bảng C"])

        # Shrinking is blocked when the removed group still has teams.
        group_c = detail["groups"][2]["id"]
        self._add_guest_team(tid, group_c, "Đội bảng C")
        status, body, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body={"groupCount": 2}, headers=self.headers
        )
        self.assertEqual(status, 400, body)
        self.assertIn("Không thể giảm số bảng", body["error"])

        # Format change is blocked once matches exist.
        group_a = detail["groups"][0]["id"]
        team1 = self._add_guest_team(tid, group_a, "Đội A1")
        team2 = self._add_guest_team(tid, group_a, "Đội A2")
        self._add_group_match(tid, group_a, team1["id"], team2["id"])
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body={"format": "round_robin"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("Không thể đổi thể thức", body["error"])

        # Delete removes the tournament and it no longer appears in the list.
        status, body, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}", headers=self.headers
        )
        self.assertEqual(status, 204, body)
        status, body, _ = self.api(
            "GET", f"/api/tournaments/{tid}", headers=self.headers
        )
        self.assertEqual(status, 404, body)
        status, list_body, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/tournaments", headers=self.headers
        )
        self.assertEqual(status, 200, list_body)
        self.assertEqual([t["id"] for t in list_body], [t2["id"]])
        status, body, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}", headers=self.headers
        )
        self.assertEqual(status, 404, body)


class NewBugListFixesTests(FixBase):
    """Covers the 24/12/2026 production bug list (categories, scores, teams, members, public)."""

    def setUp(self):
        self.club = self.create_club(suffix="bugs" + uuid.uuid4().hex[:4])
        self.club_id = self.club["club"]["id"]
        self.headers, _ = self.admin_headers(self.club)

    def _detail(self, tid):
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=self.headers)
        self.assertEqual(status, 200, detail)
        return detail

    def _start(self, tid):
        status, body, _ = self.api(
            "POST", f"/api/tournaments/{tid}/start", headers=self.headers
        )
        self.assertEqual(status, 200, body)
        return body

    def _create_member(self, name, gender=""):
        status, member, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/members",
            body={"name": name, "gender": gender},
            headers=self.headers,
        )
        self.assertEqual(status, 201, member)
        return member

    def _add_guest_team(self, tid, group_id, name, category_id=None):
        body = {
            "name": name,
            "groupId": group_id,
            "player1Name": f"{name} 1",
            "player2Name": f"{name} 2",
        }
        if category_id is not None:
            body["categoryId"] = category_id
        status, team, _ = self.api(
            "POST", f"/api/tournaments/{tid}/teams", body=body, headers=self.headers
        )
        self.assertEqual(status, 201, team)
        return team

    def _add_group_match(self, tid, group_id, team1_id, team2_id, category_id=None):
        body = {
            "groupId": group_id,
            "stage": "group",
            "roundName": "Vòng bảng",
            "team1Id": team1_id,
            "team2Id": team2_id,
        }
        if category_id is not None:
            body["categoryId"] = category_id
        status, match, _ = self.api(
            "POST", f"/api/tournaments/{tid}/matches", body=body, headers=self.headers
        )
        self.assertEqual(status, 201, match)
        return match

    def _score(self, tid, mid, score, winner_id):
        return self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{mid}",
            body={"score": score, "winnerTeamId": winner_id},
            headers=self.headers,
        )

    def test_multicategory_categories_scoping_and_gender_validation(self):
        male1 = self._create_member("Nam Một", "male")
        male2 = self._create_member("Nam Hai", "male")
        female1 = self._create_member("Nữ Một", "female")
        female2 = self._create_member("Nữ Hai", "female")

        status, tournament, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/tournaments",
            body={
                "name": "Giải đa hạng mục",
                "startDate": "2026-01-01",
                "endDate": "2026-01-02",
                "categories": [
                    {
                        "name": "Đôi nam",
                        "format": "group_stage_knockout",
                        "matchType": "doubles",
                        "pairGender": "male",
                        "groupCount": 1,
                    },
                    {
                        "name": "Đôi nam nữ",
                        "format": "knockout",
                        "matchType": "doubles",
                        "pairGender": "mixed",
                        "groupCount": 1,
                        "hasThirdPlaceMatch": True,
                        "liveRules": {
                            "scoringMode": "points",
                            "pointsToWin": 21,
                            "winBy": 2,
                            "cap": 30,
                            "setsToWin": 2,
                        },
                    },
                ],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, tournament)
        self.assertEqual(
            [c["name"] for c in tournament["categories"]], ["Đôi nam", "Đôi nam nữ"]
        )
        tid = tournament["id"]
        detail = self._detail(tid)
        cat_male = next(c for c in detail["categories"] if c["name"] == "Đôi nam")
        cat_mixed = next(c for c in detail["categories"] if c["name"] == "Đôi nam nữ")
        self.assertEqual(cat_male["pairGender"], "male")
        self.assertEqual(cat_mixed["pairGender"], "mixed")
        self.assertEqual(cat_mixed["format"], "knockout")
        self.assertEqual(cat_mixed["matchType"], "doubles")
        self.assertTrue(cat_mixed["hasThirdPlaceMatch"])
        self.assertEqual(cat_mixed["liveRules"]["setsToWin"], 2)
        self.assertEqual(len(detail["groups"]), 2)
        male_group = next(g for g in detail["groups"] if g["categoryId"] == cat_male["id"])
        mixed_group = next(g for g in detail["groups"] if g["categoryId"] == cat_mixed["id"])

        # Wrong-gender pairs are blocked by category type.
        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "Đôi nam sai giới tính",
                "categoryId": cat_male["id"],
                "groupId": male_group["id"],
                "player1Id": male1["id"],
                "player2Id": female1["id"],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("chỉ nhận VĐV nam", body["error"])

        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "Đôi nam nữ cùng giới",
                "categoryId": cat_mixed["id"],
                "groupId": mixed_group["id"],
                "player1Id": male1["id"],
                "player2Id": male2["id"],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("1 VĐV nam và 1 VĐV nữ", body["error"])

        status, male_team, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "Đôi nam hợp lệ",
                "categoryId": cat_male["id"],
                "groupId": male_group["id"],
                "player1Id": male1["id"],
                "player2Id": male2["id"],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, male_team)
        status, mixed_team1, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "Đôi nam nữ 1",
                "categoryId": cat_mixed["id"],
                "groupId": mixed_group["id"],
                "player1Id": male1["id"],
                "player2Id": female1["id"],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, mixed_team1)
        status, mixed_team2, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "Đôi nam nữ 2",
                "categoryId": cat_mixed["id"],
                "groupId": mixed_group["id"],
                "player1Id": male2["id"],
                "player2Id": female2["id"],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, mixed_team2)
        self.assertEqual(mixed_team1["categoryId"], cat_mixed["id"])
        self.assertEqual(mixed_team1["gender"], "mixed")

        # Cross-category pairing is rejected; same-category match succeeds.
        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "categoryId": cat_mixed["id"],
                "groupId": mixed_group["id"],
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": mixed_team1["id"],
                "team2Id": male_team["id"],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("thuộc hạng mục khác", body["error"])
        match = self._add_group_match(
            tid,
            mixed_group["id"],
            mixed_team1["id"],
            mixed_team2["id"],
            category_id=cat_mixed["id"],
        )
        self.assertEqual(match["categoryId"], cat_mixed["id"])

        # Category CRUD rules.
        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/categories",
            body={"name": "đôi nam", "matchType": "doubles", "pairGender": "male"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("đã tồn tại", body["error"])

        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/categories/{cat_male['id']}",
            body={
                "name": "Đôi nam hạng B",
                "matchType": "doubles",
                "pairGender": "male",
                "level": "B",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["name"], "Đôi nam hạng B")
        self.assertEqual(updated["level"], "B")

        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/categories",
            body={"name": "Đơn nữ", "matchType": "singles", "pairGender": "mixed"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("Thể thức 1-1", body["error"])

        # A category with teams cannot be deleted; an empty one can.
        status, body, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/categories/{cat_mixed['id']}", headers=self.headers
        )
        self.assertEqual(status, 400, body)
        self.assertIn("đã có đội hoặc trận đấu", body["error"])
        status, extra, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/categories",
            body={"name": "Đôi nữ", "matchType": "doubles", "pairGender": "female"},
            headers=self.headers,
        )
        self.assertEqual(status, 201, extra)
        self.assertEqual(extra["pairGender"], "female")
        status, body, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/categories/{extra['id']}", headers=self.headers
        )
        self.assertEqual(status, 204, body)

    def test_team_edit_delete_and_third_place_match(self):
        tournament = self.create_tournament(
            self.club_id,
            self.headers,
            name="Giải knockout có tranh ba",
            format="knockout",
            matchType="doubles",
            groupCount=1,
            hasThirdPlaceMatch=True,
        )
        self.assertTrue(tournament["hasThirdPlaceMatch"])
        tid = tournament["id"]
        detail = self._detail(tid)
        group_id = detail["groups"][0]["id"]
        teams = [self._add_guest_team(tid, group_id, name) for name in ("K1", "K2", "K3", "K4")]
        extra = self._add_guest_team(tid, group_id, "Đội chưa xếp")

        # Admin can rename a team.
        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/teams/{teams[0]['id']}",
            body={"name": "K1 Đổi Tên"},
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["name"], "K1 Đổi Tên")
        teams[0]["name"] = "K1 Đổi Tên"

        # Team without matches can be deleted.
        status, body, _ = self.api(
            "DELETE", f"/api/tournaments/{tid}/teams/{extra['id']}", headers=self.headers
        )
        self.assertEqual(status, 204, body)
        detail = self._detail(tid)
        self.assertNotIn(extra["id"], [t["id"] for t in detail["teams"]])

        self._start(tid)
        status, schedule, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 200, schedule)
        detail = self._detail(tid)
        self.assertEqual(
            sorted(m["stage"] for m in detail["matches"]),
            ["final", "semi_final", "semi_final", "third_place"],
        )
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        final = next(m for m in detail["matches"] if m["stage"] == "final")
        third = next(m for m in detail["matches"] if m["stage"] == "third_place")
        self.assertEqual(len(semis), 2)

        status, body, _ = self._score(tid, semis[0]["id"], "21-15", semis[0]["team1Id"])
        self.assertEqual(status, 200, body)
        # A team with a completed match cannot be deleted.
        status, body, _ = self.api(
            "DELETE",
            f"/api/tournaments/{tid}/teams/{semis[0]['team1Id']}",
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("đã có kết quả thi đấu", body["error"])

        status, body, _ = self._score(tid, semis[1]["id"], "12-21", semis[1]["team2Id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        final = next(m for m in detail["matches"] if m["stage"] == "final")
        third = next(m for m in detail["matches"] if m["stage"] == "third_place")
        expected_losers = {
            m["team2Id"] if m["winnerTeamId"] == m["team1Id"] else m["team1Id"]
            for m in semis
        }
        self.assertEqual({third["team1Id"], third["team2Id"]}, expected_losers)
        self.assertIsNotNone(final["team1Id"])
        self.assertIsNotNone(final["team2Id"])

        names = {t["id"]: t["name"] for t in detail["teams"]}
        third_winner_id = third["team1Id"]
        status, body, _ = self._score(tid, third["id"], "21-18", third_winner_id)
        self.assertEqual(status, 200, body)
        final_winner_id = final["team1Id"]
        final_loser_id = final["team2Id"]
        status, body, _ = self._score(tid, final["id"], "21-19", final_winner_id)
        self.assertEqual(status, 200, body)

        detail = self._detail(tid)
        self.assertEqual(detail["tournament"]["status"], "completed")
        self.assertEqual(detail["tournament"]["championTeam"], names[final_winner_id])
        self.assertEqual(detail["tournament"]["runnerUpTeam"], names[final_loser_id])
        self.assertEqual(detail["tournament"]["thirdPlaceTeam"], names[third_winner_id])
        category = detail["categories"][0]
        self.assertEqual(category["thirdPlaceTeam"], names[third_winner_id])
        self.assertEqual(category["championTeam"], names[final_winner_id])

    def test_no_third_place_match_records_joint_third(self):
        tournament = self.create_tournament(
            self.club_id,
            self.headers,
            name="Giải knockout không tranh ba",
            format="knockout",
            matchType="doubles",
            groupCount=1,
            hasThirdPlaceMatch=False,
        )
        tid = tournament["id"]
        detail = self._detail(tid)
        group_id = detail["groups"][0]["id"]
        for name in ("J1", "J2", "J3", "J4"):
            self._add_guest_team(tid, group_id, name)
        self._start(tid)
        status, schedule, _ = self.api(
            "POST", f"/api/tournaments/{tid}/auto-schedule", headers=self.headers
        )
        self.assertEqual(status, 200, schedule)
        self.assertEqual(schedule["created"], 3)
        detail = self._detail(tid)
        self.assertFalse(any(m["stage"] == "third_place" for m in detail["matches"]))
        semis = sorted(
            [m for m in detail["matches"] if m["stage"] == "semi_final"],
            key=lambda m: m["orderIndex"],
        )
        for semi in semis:
            status, body, _ = self._score(tid, semi["id"], "21-10", semi["team1Id"])
            self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        final = next(m for m in detail["matches"] if m["stage"] == "final")
        status, body, _ = self._score(tid, final["id"], "21-14", final["team1Id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        self.assertEqual(detail["tournament"]["status"], "completed")
        self.assertTrue(detail["tournament"]["thirdPlaceTeam"].startswith("Đồng hạng ba"))
        self.assertTrue(
            detail["categories"][0]["thirdPlaceTeam"].startswith("Đồng hạng ba")
        )

    def test_invalid_scores_blocked_and_multiset_edit_recalculates(self):
        tournament = self.create_tournament(
            self.club_id,
            self.headers,
            name="Giải 3 ván kiểm tra tỉ số",
            groupCount=1,
            liveRules={
                "scoringMode": "points",
                "pointsToWin": 21,
                "winBy": 2,
                "cap": 30,
                "setsToWin": 2,
            },
        )
        tid = tournament["id"]
        detail = self._detail(tid)
        group_id = detail["groups"][0]["id"]
        team1 = self._add_guest_team(tid, group_id, "Cặp 1")
        team2 = self._add_guest_team(tid, group_id, "Cặp 2")
        match = self._add_group_match(tid, group_id, team1["id"], team2["id"])
        mid = match["id"]
        self._start(tid)

        for invalid, expected in (
            ("1-0", "không hợp lệ"),
            ("21-20", "không hợp lệ"),
            ("20-18", "không hợp lệ"),
            ("21-15", "chưa hợp lệ để kết thúc trận"),
            ("21-15,21-10,21-5", "đã kết thúc sau ván 2"),
            ("21-15,15-21", "chưa hợp lệ để kết thúc trận"),
        ):
            status, body, _ = self._score(tid, mid, invalid, team1["id"])
            self.assertEqual(status, 400, (invalid, body))
            self.assertIn(expected, body["error"], (invalid, body))

        detail = self._detail(tid)
        stored = next(m for m in detail["matches"] if m["id"] == mid)
        self.assertEqual(stored["status"], "pending")
        self.assertEqual(stored["score"], "Chưa đấu")
        self.assertIsNone(stored["winnerTeamId"])

        status, body, _ = self._score(tid, mid, "21-15,19-21,21-10", team1["id"])
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"], "21-15,19-21,21-10")
        self.assertEqual(body["winnerTeamId"], team1["id"])
        self.assertEqual(body["status"], "completed")

        # Editing all sets of a played best-of-3 flips the winner and recalculates table.
        status, body, _ = self._score(tid, mid, "10-21,21-15,17-21", team2["id"])
        self.assertEqual(status, 200, body)
        self.assertEqual(body["score"], "10-21,21-15,17-21")
        self.assertEqual(body["winnerTeamId"], team2["id"])
        detail = self._detail(tid)
        stats1 = next(t for t in detail["teams"] if t["id"] == team1["id"])
        stats2 = next(t for t in detail["teams"] if t["id"] == team2["id"])
        self.assertEqual(stats1["matchesLost"], 1)
        self.assertEqual(stats1["matchesWon"], 0)
        self.assertEqual(stats2["matchesLost"], 0)
        self.assertEqual(stats2["matchesWon"], 1)
        self.assertEqual(stats2["points"], 3)
        self.assertEqual(stats1["points"], 0)
        self.assertEqual(stats1["pointDifference"], -9)
        self.assertEqual(stats2["pointDifference"], 9)

        # A contradicting winner is still rejected and the stored result is untouched.
        status, body, _ = self._score(tid, mid, "10-21,21-15,17-21", team1["id"])
        self.assertEqual(status, 400, body)
        self.assertIn("Đội thắng không khớp với tỉ số", body["error"])
        detail = self._detail(tid)
        stored = next(m for m in detail["matches"] if m["id"] == mid)
        self.assertEqual(stored["score"], "10-21,21-15,17-21")

    def test_standings_win_three_lose_zero_and_head_to_head_tiebreak(self):
        tournament = self.create_tournament(
            self.club_id,
            self.headers,
            name="Giải điểm 3-0 và đối đầu",
            groupCount=1,
        )
        tid = tournament["id"]
        detail = self._detail(tid)
        group_id = detail["groups"][0]["id"]
        team_a = self._add_guest_team(tid, group_id, "A")
        team_b = self._add_guest_team(tid, group_id, "B")
        team_c = self._add_guest_team(tid, group_id, "C")
        match_ac = self._add_group_match(tid, group_id, team_a["id"], team_c["id"])
        match_ba = self._add_group_match(tid, group_id, team_b["id"], team_a["id"])
        match_cb = self._add_group_match(tid, group_id, team_c["id"], team_b["id"])
        self._start(tid)

        status, body, _ = self._score(tid, match_ac["id"], "21-15", team_a["id"])
        self.assertEqual(status, 200, body)
        detail = self._detail(tid)
        stats = {t["id"]: t for t in detail["teams"]}
        self.assertEqual(stats[team_a["id"]]["points"], 3)
        self.assertEqual(stats[team_c["id"]]["points"], 0)

        status, body, _ = self._score(tid, match_ba["id"], "21-17", team_b["id"])
        self.assertEqual(status, 200, body)
        status, body, _ = self._score(tid, match_cb["id"], "21-19", team_c["id"])
        self.assertEqual(status, 200, body)

        detail = self._detail(tid)
        stats = {t["id"]: t for t in detail["teams"]}
        for team in (team_a, team_b, team_c):
            row = stats[team["id"]]
            self.assertEqual(row["points"], 3)
            self.assertEqual(row["matchesWon"], 1)
            self.assertEqual(row["matchesLost"], 1)
        self.assertEqual(stats[team_a["id"]]["pointDifference"], 2)
        self.assertEqual(stats[team_b["id"]]["pointDifference"], 2)
        self.assertEqual(stats[team_c["id"]]["pointDifference"], -4)

        # A and B are level on points and point difference; B beat A head-to-head.
        final = next(m for m in detail["matches"] if m["stage"] == "final")
        self.assertEqual(final["team1Id"], team_b["id"])
        self.assertEqual(final["team2Id"], team_a["id"])

    def test_category_level_accepts_numeric_ranks_and_rejects_too_long(self):
        status, tournament, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/tournaments",
            body={
                "name": "Giải hạng số",
                "startDate": "2026-01-01",
                "endDate": "2026-01-02",
                "categories": [
                    {
                        "format": "group_stage_knockout",
                        "matchType": "doubles",
                        "pairGender": "male",
                        "level": "2",
                        "groupCount": 1,
                    },
                    {
                        "format": "group_stage_knockout",
                        "matchType": "doubles",
                        "pairGender": "mixed",
                        "level": "Hạng 3",
                        "groupCount": 1,
                    },
                ],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, tournament)
        cats = tournament["categories"]
        self.assertEqual(
            [c["name"] for c in cats], ["Đôi nam hạng 2", "Đôi nam nữ hạng 3"]
        )
        self.assertEqual([c["level"] for c in cats], ["2", "3"])

        tid = tournament["id"]
        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/categories/{cats[0]['id']}",
            body={
                "name": "Đôi nam hạng 4",
                "matchType": "doubles",
                "pairGender": "male",
                "level": "Hạng 4",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["level"], "4")
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/categories/{cats[0]['id']}",
            body={
                "name": "Đôi nam hạng dài",
                "matchType": "doubles",
                "pairGender": "male",
                "level": "x" * 21,
            },
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("tối đa 20 ký tự", body["error"])

    def test_duplicate_athlete_across_categories_blocked_in_schedule_and_live(self):
        an = self._create_member("An", "male")
        tuan = self._create_member("Tuấn", "male")
        binh = self._create_member("Bình", "male")
        cuong = self._create_member("Cường", "male")
        dung = self._create_member("Dũng", "male")
        hung = self._create_member("Hùng", "male")
        nu = self._create_member("Nữ", "female")
        lan = self._create_member("Lan", "female")
        hoa = self._create_member("Hoa", "female")

        status, tournament, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/tournaments",
            body={
                "name": "Giải trùng VĐV",
                "startDate": "2026-01-01",
                "endDate": "2026-01-02",
                "categories": [
                    {
                        "name": "Đôi nam",
                        "format": "group_stage_knockout",
                        "matchType": "doubles",
                        "pairGender": "male",
                        "groupCount": 1,
                    },
                    {
                        "name": "Đôi nam nữ",
                        "format": "group_stage_knockout",
                        "matchType": "doubles",
                        "pairGender": "mixed",
                        "groupCount": 1,
                    },
                ],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, tournament)
        tid = tournament["id"]
        detail = self._detail(tid)
        cat_male = next(c for c in detail["categories"] if c["name"] == "Đôi nam")
        cat_mixed = next(c for c in detail["categories"] if c["name"] == "Đôi nam nữ")
        male_group = next(g for g in detail["groups"] if g["categoryId"] == cat_male["id"])
        mixed_group = next(g for g in detail["groups"] if g["categoryId"] == cat_mixed["id"])

        def add_team(name, category, group, p1, p2):
            status, team, _ = self.api(
                "POST",
                f"/api/tournaments/{tid}/teams",
                body={
                    "name": name,
                    "categoryId": category["id"],
                    "groupId": group["id"],
                    "player1Id": p1["id"],
                    "player2Id": p2["id"],
                },
                headers=self.headers,
            )
            self.assertEqual(status, 201, team)
            return team

        male1 = add_team("Đôi nam 1", cat_male, male_group, an, tuan)
        male2 = add_team("Đôi nam 2", cat_male, male_group, binh, cuong)
        mixed1 = add_team("Đôi nam nữ 1", cat_mixed, mixed_group, dung, lan)
        mixed2 = add_team("Đôi nam nữ 2", cat_mixed, mixed_group, hung, hoa)

        status, male_match, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "categoryId": cat_male["id"],
                "groupId": male_group["id"],
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": male1["id"],
                "team2Id": male2["id"],
                "scheduledAt": "08:00",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, male_match)
        status, mixed_match, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "categoryId": cat_mixed["id"],
                "groupId": mixed_group["id"],
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": mixed1["id"],
                "team2Id": mixed2["id"],
                "scheduledAt": "08:05",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, mixed_match)

        # Editing the mixed pair to reuse An at 08:05 conflicts with male pair at 08:00.
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/teams/{mixed1['id']}",
            body={"player1Id": an["id"], "player2Id": lan["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("Trùng vận động viên", body["error"])
        self.assertIn("An", body["error"])

        # Scheduling a new mixed match sharing An at the same 08:00 slot is blocked.
        mixed3 = add_team("Đôi nam nữ 3", cat_mixed, mixed_group, an, nu)
        for scheduled_at in ("08:00",):
            status, body, _ = self.api(
                "POST",
                f"/api/tournaments/{tid}/matches",
                body={
                    "categoryId": cat_mixed["id"],
                    "groupId": mixed_group["id"],
                    "stage": "group",
                    "roundName": "Vòng bảng",
                    "team1Id": mixed3["id"],
                    "team2Id": mixed2["id"],
                    "scheduledAt": scheduled_at,
                },
                headers=self.headers,
            )
            self.assertEqual(status, 400, body)
            self.assertIn("Trùng vận động viên", body["error"])
            self.assertIn("An", body["error"])

        # Different time slot is allowed, but starting both matches live at once is not.
        status, mixed_late, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "categoryId": cat_mixed["id"],
                "groupId": mixed_group["id"],
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": mixed3["id"],
                "team2Id": mixed2["id"],
                "scheduledAt": "10:00",
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, mixed_late)
        self._start(tid)
        status, live1, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/live",
            body={"kind": "tournament", "tournamentMatchId": male_match["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 201, live1)
        status, body, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/live",
            body={"kind": "tournament", "tournamentMatchId": mixed_late["id"]},
            headers=self.headers,
        )
        self.assertEqual(status, 409, body)
        self.assertIn("Trùng vận động viên", body["error"])
        self.assertIn("An", body["error"])

    def test_club_phone_member_delete_gender_and_public_visibility(self):
        # Club phone is returned on create and persists after update/reload.
        status, admin_club, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/admin", headers=self.headers
        )
        self.assertEqual(status, 200, admin_club)
        self.assertEqual(admin_club["phone"], "0900000001")
        status, updated, _ = self.api(
            "PUT",
            f"/api/clubs/{self.club_id}",
            body={"phone": "0912345678"},
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["phone"], "0912345678")
        status, admin_club, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/admin", headers=self.headers
        )
        self.assertEqual(admin_club["phone"], "0912345678")

        # Members store gender and can be edited.
        m_male = self._create_member("Thành viên Nam", "male")
        m_female = self._create_member("Thành viên Nữ", "female")
        self.assertEqual(m_male["gender"], "male")
        status, edited, _ = self.api(
            "PUT",
            f"/api/clubs/{self.club_id}/members/{m_female['id']}",
            body={"gender": "other"},
            headers=self.headers,
        )
        self.assertEqual(status, 200, edited)
        self.assertEqual(edited["gender"], "other")
        status, body, _ = self.api(
            "PUT",
            f"/api/clubs/{self.club_id}/members/{m_female['id']}",
            body={"gender": "khong-hop-le"},
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        status, edited, _ = self.api(
            "PUT",
            f"/api/clubs/{self.club_id}/members/{m_female['id']}",
            body={"gender": "female"},
            headers=self.headers,
        )
        self.assertEqual(status, 200, edited)

        # Member without history can be hard-deleted.
        m_free = self._create_member("Thành viên tạm")
        status, body, _ = self.api(
            "DELETE",
            f"/api/clubs/{self.club_id}/members/{m_free['id']}",
            headers=self.headers,
        )
        self.assertEqual(status, 204, body)
        status, members, _ = self.api(
            "GET", f"/api/clubs/{self.club_id}/members", headers=self.headers
        )
        self.assertNotIn(m_free["id"], [m["id"] for m in members])

        # Member in a tournament team is protected from deletion.
        tournament = self.create_tournament(
            self.club_id, self.headers, name="Giải bảo toàn lịch sử", groupCount=1
        )
        tid = tournament["id"]
        detail = self._detail(tid)
        group_id = detail["groups"][0]["id"]
        status, team, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/teams",
            body={
                "name": "Đội có VĐV",
                "groupId": group_id,
                "player1Id": m_male["id"],
                "player2Id": m_female["id"],
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, team)
        status, body, _ = self.api(
            "DELETE",
            f"/api/clubs/{self.club_id}/members/{m_male['id']}",
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("không thể xóa", body["error"])
        self.assertIn("Tạm nghỉ", body["error"])

        # Member with club match history is also protected.
        m_match_a = self._create_member("VĐV trận A", "male")
        m_match_b = self._create_member("VĐV trận B", "male")
        status, club_match, _ = self.api(
            "POST",
            f"/api/clubs/{self.club_id}/matches",
            body={
                "matchType": "doubles",
                "team1Player1Id": m_match_a["id"],
                "team2Player1Id": m_match_b["id"],
                "team1Name": "A",
                "team2Name": "B",
                "detailScore": "21-15",
                "winnerTeam": 1,
                "lossFeePerPlayer": 0,
            },
            headers=self.headers,
        )
        self.assertEqual(status, 201, club_match)
        status, body, _ = self.api(
            "DELETE",
            f"/api/clubs/{self.club_id}/members/{m_match_a['id']}",
            headers=self.headers,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("không thể xóa", body["error"])

        # Private club blocks unauthenticated tournament reads; public club allows them.
        slug = self.club["club"]["slug"]
        status, body, _ = self.api("GET", f"/api/clubs/{self.club_id}/tournaments")
        self.assertEqual(status, 401, body)
        status, body, _ = self.api("GET", f"/api/tournaments/{tid}")
        self.assertEqual(status, 401, body)
        status, public_body, _ = self.api("GET", f"/api/clubs/slug/{slug}")
        self.assertEqual(status, 200, public_body)
        self.assertFalse(public_body["isPublic"])
        self.assertEqual(public_body["phone"], "0912345678")

        status, updated, _ = self.api(
            "PUT",
            f"/api/clubs/{self.club_id}",
            body={"isPublic": True},
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertTrue(updated["isPublic"])
        status, body, _ = self.api("GET", f"/api/clubs/{self.club_id}/tournaments")
        self.assertEqual(status, 200, body)
        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}")
        self.assertEqual(status, 200, detail)
        self.assertEqual(detail["tournament"]["id"], tid)
        self.assertEqual(len(detail["teams"]), 1)
        status, public_body, _ = self.api("GET", f"/api/clubs/slug/{slug}")
        self.assertTrue(public_body["isPublic"])
        self.assertEqual(public_body["phone"], "0912345678")

        status, updated, _ = self.api(
            "PUT",
            f"/api/clubs/{self.club_id}",
            body={"isPublic": False},
            headers=self.headers,
        )
        self.assertEqual(status, 200, updated)
        status, body, _ = self.api("GET", f"/api/tournaments/{tid}")
        self.assertEqual(status, 401, body)


class TournamentBackgroundAndUpcomingTests(FixBase):
    TINY_PNG = (
        "data:image/png;base64,"
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )

    def _set_public(self, club_id, headers, is_public=True):
        status, body, _ = self.api(
            "PUT",
            f"/api/clubs/{club_id}",
            body={"isPublic": is_public},
            headers=headers,
        )
        self.assertEqual(status, 200, body)

    def test_01_background_upload_validation_and_update(self):
        club = self.create_club(suffix="bg01")
        club_id = club["club"]["id"]
        headers, _ = self.admin_headers(club)

        for invalid in (
            "javascript:alert(1)",
            "https://example.com/background.jpg",
            "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
            "data:image/png;base64,!!!not-base64!!!",
            "data:image/png;base64,",
        ):
            status, body, _ = self.api(
                "POST",
                f"/api/clubs/{club_id}/tournaments",
                body={"name": "Giải ảnh lỗi", "groupCount": 1, "backgroundUrl": invalid},
                headers=headers,
            )
            self.assertEqual(status, 400, (invalid, body))

        tournament = self.create_tournament(
            club_id,
            headers,
            name="Giải có ảnh nền",
            groupCount=1,
            backgroundUrl=self.TINY_PNG,
        )
        self.assertEqual(tournament["backgroundUrl"], self.TINY_PNG)
        tid = tournament["id"]

        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=headers)
        self.assertEqual(status, 200, detail)
        self.assertEqual(detail["tournament"]["backgroundUrl"], self.TINY_PNG)
        status, listed, _ = self.api(
            "GET", f"/api/clubs/{club_id}/tournaments", headers=headers
        )
        self.assertEqual(status, 200, listed)
        self.assertEqual(listed[0]["backgroundUrl"], self.TINY_PNG)

        # Public viewers can read the background of a public club.
        self._set_public(club_id, headers, True)
        status, public_detail, _ = self.api("GET", f"/api/tournaments/{tid}")
        self.assertEqual(status, 200, public_detail)
        self.assertEqual(public_detail["tournament"]["backgroundUrl"], self.TINY_PNG)
        self._set_public(club_id, headers, False)

        # Invalid updates are rejected and do not overwrite the stored image.
        status, body, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body={"backgroundUrl": "https://example.com/x.png"},
            headers=headers,
        )
        self.assertEqual(status, 400, body)

        # Clearing the background works with null.
        status, cleared, _ = self.api(
            "PUT", f"/api/tournaments/{tid}", body={"backgroundUrl": None}, headers=headers
        )
        self.assertEqual(status, 200, cleared)
        self.assertIsNone(cleared["backgroundUrl"])

        # Completed tournaments may still change/remove their background image.
        conn = sqlite3.connect(self.server.db_path, timeout=5)
        try:
            conn.execute("UPDATE tournaments SET status = 'completed' WHERE id = ?", (tid,))
            conn.commit()
        finally:
            conn.close()
        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body={"backgroundUrl": self.TINY_PNG},
            headers=headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated["backgroundUrl"], self.TINY_PNG)
        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body={"backgroundUrl": None},
            headers=headers,
        )
        self.assertEqual(status, 200, updated)
        self.assertIsNone(updated["backgroundUrl"])

    def test_02_public_upcoming_tournaments_scope_and_order(self):
        today = (datetime.now(timezone.utc) + timedelta(hours=7)).date()

        def day(offset):
            return (today + timedelta(days=offset)).isoformat()

        public_club = self.create_club(suffix="up-pub")
        public_id = public_club["club"]["id"]
        public_headers, _ = self.admin_headers(public_club)
        self._set_public(public_id, public_headers, True)

        private_club = self.create_club(suffix="up-priv")
        private_id = private_club["club"]["id"]
        private_headers, _ = self.admin_headers(private_club)

        demo_club = self.create_club(suffix="up-demo")
        demo_id = demo_club["club"]["id"]
        demo_headers, _ = self.admin_headers(demo_club)
        self._set_public(demo_id, demo_headers, True)
        conn = sqlite3.connect(self.server.db_path, timeout=5)
        try:
            conn.execute("UPDATE clubs SET data_class = 'demo' WHERE id = ?", (demo_id,))
            conn.commit()
        finally:
            conn.close()

        scheduled_later = self.create_tournament(
            public_id,
            public_headers,
            name="Giải sắp xa",
            groupCount=1,
            startDate=day(10),
            endDate=day(11),
        )
        scheduled_soon = self.create_tournament(
            public_id,
            public_headers,
            name="Giải sắp gần",
            groupCount=1,
            startDate=day(3),
            endDate=day(4),
            backgroundUrl=self.TINY_PNG,
        )
        ongoing = self.create_tournament(
            public_id,
            public_headers,
            name="Giải đang chạy",
            groupCount=1,
            startDate=day(0),
            endDate=day(2),
        )
        completed = self.create_tournament(
            public_id,
            public_headers,
            name="Giải đã xong",
            groupCount=1,
            startDate=day(-2),
            endDate=day(-1),
        )
        stale_scheduled = self.create_tournament(
            public_id,
            public_headers,
            name="Giải cũ chưa chốt",
            groupCount=1,
            startDate=day(-5),
            endDate=day(-4),
        )
        self.create_tournament(
            private_id,
            private_headers,
            name="Giải CLB riêng tư",
            groupCount=1,
            startDate=day(1),
            endDate=day(2),
        )
        self.create_tournament(
            demo_id,
            demo_headers,
            name="Giải CLB demo",
            groupCount=1,
            startDate=day(1),
            endDate=day(2),
        )

        conn = sqlite3.connect(self.server.db_path, timeout=5)
        try:
            conn.execute(
                "UPDATE tournaments SET status = 'ongoing' WHERE id = ?", (ongoing["id"],)
            )
            conn.execute(
                "UPDATE tournaments SET status = 'completed' WHERE id = ?", (completed["id"],)
            )
            conn.commit()
        finally:
            conn.close()

        status, rows, _ = self.api("GET", "/api/public/upcoming-tournaments")
        self.assertEqual(status, 200, rows)
        names = [row["name"] for row in rows]
        self.assertEqual(
            names,
            ["Giải đang chạy", "Giải sắp gần", "Giải sắp xa"],
            names,
        )
        self.assertNotIn(stale_scheduled["id"], [row["id"] for row in rows])
        self.assertNotIn(completed["id"], [row["id"] for row in rows])
        for row in rows:
            self.assertEqual(row["clubId"], public_id)
            self.assertEqual(row["clubSlug"], public_club["club"]["slug"])
            self.assertTrue(row["categories"])
            self.assertIn("teamCount", row)
            self.assertIn("matchCount", row)
            self.assertIn("completedMatchCount", row)

        soon_row = next(row for row in rows if row["id"] == scheduled_soon["id"])
        self.assertEqual(soon_row["status"], "scheduled")
        self.assertEqual(soon_row["backgroundUrl"], self.TINY_PNG)
        self.assertIsNotNone(soon_row["startDate"])

        status, limited, _ = self.api("GET", "/api/public/upcoming-tournaments?limit=1")
        self.assertEqual(status, 200, limited)
        self.assertEqual([row["id"] for row in limited], [ongoing["id"]])

        self._set_public(public_id, public_headers, False)
        status, rows_after, _ = self.api("GET", "/api/public/upcoming-tournaments")
        self.assertEqual(status, 200, rows_after)
        self.assertEqual(rows_after, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
