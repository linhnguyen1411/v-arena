"""Courts, expected start times and conflict-prevention tests (stdlib unittest)."""

from __future__ import annotations

import uuid

from tests.test_live import LiveBase


class CourtSetupTests(LiveBase):
    def test_court_setup_validation_and_update(self):
        suffix = uuid.uuid4().hex[:6]
        club, admin = self.make_club(suffix=suffix)
        tournament = self.make_tournament(
            club["id"],
            admin,
            courts=[{"name": "Sân 1"}, {"name": "Sân 2"}],
        )
        self.assertEqual([c["name"] for c in tournament["courts"]], ["Sân 1", "Sân 2"])
        self.assertEqual([c["orderIndex"] for c in tournament["courts"]], [0, 1])
        court1_id = tournament["courts"][0]["id"]
        court2_id = tournament["courts"][1]["id"]

        status, detail, _ = self.api(
            "GET", f"/api/tournaments/{tournament['id']}", headers=admin
        )
        self.assertEqual(status, 200, detail)
        self.assertEqual(len(detail["tournament"]["courts"]), 2)

        status, listing, _ = self.api(
            "GET", f"/api/clubs/{club['id']}/tournaments", headers=admin
        )
        self.assertEqual(status, 200, listing)
        row = next(item for item in listing if item["id"] == tournament["id"])
        self.assertEqual([c["name"] for c in row["courts"]], ["Sân 1", "Sân 2"])

        # Duplicate / empty / excessive courts rejected
        status, dup, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/tournaments",
            body={"name": "Giải trùng sân", "courts": ["Sân 1", "sân 1"]},
            headers=admin,
        )
        self.assertEqual(status, 400, dup)
        self.assertIn("trùng", dup["error"].lower())
        status, empty, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/tournaments",
            body={"name": "Giải sân rỗng", "courts": ["   "]},
            headers=admin,
        )
        self.assertEqual(status, 400, empty)
        status, too_many, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/tournaments",
            body={
                "name": "Giải nhiều sân",
                "courts": [f"Sân {index}" for index in range(21)],
            },
            headers=admin,
        )
        self.assertEqual(status, 400, too_many)

        # Rename keeps id, new court gets appended, ordering follows payload
        status, updated, _ = self.api(
            "PUT",
            f"/api/tournaments/{tournament['id']}",
            body={
                "courts": [
                    {"id": court2_id, "name": "Sân Trung tâm"},
                    {"id": court1_id, "name": "Sân 1"},
                    {"name": "Sân 3"},
                ]
            },
            headers=admin,
        )
        self.assertEqual(status, 200, updated)
        self.assertEqual(
            [(c["id"], c["name"]) for c in updated["courts"][:2]],
            [(court2_id, "Sân Trung tâm"), (court1_id, "Sân 1")],
        )
        self.assertEqual(updated["courts"][2]["name"], "Sân 3")

        # Foreign court id rejected
        status, bad, _ = self.api(
            "PUT",
            f"/api/tournaments/{tournament['id']}",
            body={"courts": [{"id": 999999, "name": "Sân lạ"}]},
            headers=admin,
        )
        self.assertEqual(status, 400, bad)

        self.start_tournament(tournament["id"], admin)
        t1 = self.add_team(tournament["id"], admin, "Đội A")
        t2 = self.add_team(tournament["id"], admin, "Đội B")
        match = self.add_match(
            tournament["id"],
            admin,
            t1["id"],
            t2["id"],
            courtId=court1_id,
            scheduledAt="08:00",
        )
        self.assertEqual(match["courtId"], court1_id)
        self.assertEqual(match["courtName"], "Sân 1")
        self.assertEqual(match["scheduledAt"], "08:00")

        status, detail, _ = self.api(
            "GET", f"/api/tournaments/{tournament['id']}", headers=admin
        )
        self.assertEqual(status, 200, detail)
        row = next(item for item in detail["matches"] if item["id"] == match["id"])
        self.assertEqual(row["courtId"], court1_id)
        self.assertEqual(row["courtName"], "Sân 1")

        # Removing a court with an assigned match is blocked
        status, blocked, _ = self.api(
            "PUT",
            f"/api/tournaments/{tournament['id']}",
            body={"courts": [{"id": court2_id, "name": "Sân Trung tâm"}]},
            headers=admin,
        )
        self.assertEqual(status, 400, blocked)
        self.assertIn("Sân 1", blocked["error"])

        # Unassign match then remove court succeeds
        status, cleared, _ = self.api(
            "PUT",
            f"/api/tournaments/{tournament['id']}/matches/{match['id']}",
            body={"courtId": None},
            headers=admin,
        )
        self.assertEqual(status, 200, cleared)
        self.assertIsNone(cleared["courtId"])
        self.assertIsNone(cleared["courtName"])
        status, removed, _ = self.api(
            "PUT",
            f"/api/tournaments/{tournament['id']}",
            body={"courts": [{"id": court2_id, "name": "Sân Trung tâm"}]},
            headers=admin,
        )
        self.assertEqual(status, 200, removed)
        self.assertEqual([c["name"] for c in removed["courts"]], ["Sân Trung tâm"])


class MatchScheduleConflictTests(LiveBase):
    def test_time_normalization_and_team_court_conflicts(self):
        suffix = uuid.uuid4().hex[:6]
        club, admin = self.make_club(suffix=suffix)
        tournament = self.make_tournament(
            club["id"],
            admin,
            courts=[{"name": "Sân A"}, {"name": "Sân B"}],
        )
        tid = tournament["id"]
        court_a = tournament["courts"][0]["id"]
        court_b = tournament["courts"][1]["id"]
        self.start_tournament(tid, admin)
        teams = [
            self.add_team(tid, admin, f"Đội {label}") for label in ("Một", "Hai", "Ba", "Bốn")
        ]
        t1, t2, t3, t4 = [team["id"] for team in teams]

        first = self.add_match(
            tid,
            admin,
            t1,
            t2,
            courtId=court_a,
            scheduledAt="8:05",
            stage="group",
            roundName="Vòng bảng",
        )
        self.assertEqual(first["scheduledAt"], "08:05")
        self.assertEqual(first["courtName"], "Sân A")

        # Team 1 cannot play another match on another court within the window
        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": t1,
                "team2Id": t3,
                "courtId": court_b,
                "scheduledAt": "08:12",
            },
            headers=admin,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("Trùng đội", body["error"])
        self.assertIn("2 sân", body["error"])

        # Same court cannot host two matches within the window
        status, body, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": t3,
                "team2Id": t4,
                "courtId": court_a,
                "scheduledAt": "08:10",
            },
            headers=admin,
        )
        self.assertEqual(status, 400, body)
        self.assertIn("Trùng sân", body["error"])

        # Different court + different teams at the same time is allowed
        second = self.add_match(
            tid,
            admin,
            t3,
            t4,
            courtId=court_b,
            scheduledAt="08:05",
            roundName="Vòng bảng",
        )
        self.assertEqual(second["courtId"], court_b)

        # Same team once the minimum 10-minute gap is reached is allowed
        third = self.add_match(
            tid,
            admin,
            t1,
            t3,
            courtId=court_a,
            scheduledAt="08:15",
            roundName="Bán kết",
        )
        self.assertEqual(third["scheduledAt"], "08:15")

        # Invalid time rejected; invalid court rejected
        status, bad_time, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "stage": "final",
                "roundName": "Chung kết",
                "team1Id": t2,
                "team2Id": t4,
                "scheduledAt": "25:00",
            },
            headers=admin,
        )
        self.assertEqual(status, 400, bad_time)
        self.assertIn("Giờ thi đấu", bad_time["error"])
        status, bad_court, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "stage": "final",
                "roundName": "Chung kết",
                "team1Id": t2,
                "team2Id": t4,
                "courtId": 999999,
            },
            headers=admin,
        )
        self.assertEqual(status, 400, bad_court)
        self.assertIn("Sân", bad_court["error"])

        # Updating an existing match into a conflict is rejected
        status, update_conflict, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{second['id']}",
            body={"scheduledAt": "08:10"},
            headers=admin,
        )
        self.assertEqual(status, 400, update_conflict)
        self.assertIn("Trùng đội", update_conflict["error"])
        status, update_team_conflict, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{second['id']}",
            body={"courtId": court_a, "team1Id": t1, "scheduledAt": "08:00"},
            headers=admin,
        )
        self.assertEqual(status, 400, update_team_conflict)
        self.assertIn("Trùng đội", update_team_conflict["error"])

        # Court conflict on update without shared teams
        self.add_match(
            tid, admin, t2, t4, courtId=court_b, scheduledAt="14:00", roundName="Vòng bảng"
        )
        afternoon = self.add_match(
            tid, admin, t1, t3, courtId=court_a, scheduledAt="14:00", roundName="Vòng bảng"
        )
        status, court_only_conflict, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{afternoon['id']}",
            body={"courtId": court_b},
            headers=admin,
        )
        self.assertEqual(status, 400, court_only_conflict)
        self.assertIn("Trùng sân", court_only_conflict["error"])

        # Successful move updates court name in response
        status, moved, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{second['id']}",
            body={"courtId": court_a, "scheduledAt": "10:00"},
            headers=admin,
        )
        # Team 3 also plays third match at 08:15 on court A, 10:00 is fine.
        self.assertEqual(status, 200, moved)
        self.assertEqual(moved["courtName"], "Sân A")
        self.assertEqual(moved["scheduledAt"], "10:00")

        # Legacy free-text schedule stays accepted for backwards compatibility
        legacy = self.add_match(
            tid, admin, t2, t4, roundName="Chung kết", scheduledAt="19:30 Thứ Bảy"
        )
        self.assertEqual(legacy["scheduledAt"], "19:30 Thứ Bảy")

        # Completed matches no longer block the same team at the same time
        status, scored, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{first['id']}",
            body={"score": "21-15", "winnerTeamId": t1},
            headers=admin,
        )
        self.assertEqual(status, 200, scored)
        self.assertEqual(scored["status"], "completed")
        status, parallel, _ = self.api(
            "POST",
            f"/api/tournaments/{tid}/matches",
            body={
                "stage": "group",
                "roundName": "Vòng bảng",
                "team1Id": t1,
                "team2Id": t4,
                "courtId": court_b,
                "scheduledAt": "15:00",
            },
            headers=admin,
        )
        # second match is on court A at 10:00 and t4 plays legacy at 19:30; t1 free.
        self.assertEqual(status, 201, parallel)


class LiveCourtTests(LiveBase):
    def test_live_court_name_and_live_conflicts(self):
        suffix = uuid.uuid4().hex[:6]
        club, admin = self.make_club(suffix=suffix)
        tournament = self.make_tournament(
            club["id"],
            admin,
            courts=[{"name": "Sân A"}, {"name": "Sân B"}],
        )
        tid = tournament["id"]
        court_a = tournament["courts"][0]["id"]
        court_b = tournament["courts"][1]["id"]
        self.start_tournament(tid, admin)
        teams = [
            self.add_team(tid, admin, f"Đội {label}") for label in ("Một", "Hai", "Ba", "Bốn")
        ]
        t1, t2, t3, t4 = [team["id"] for team in teams]

        match1 = self.add_match(
            tid, admin, t1, t2, courtId=court_a, scheduledAt="08:00", roundName="Bán kết 1"
        )
        match2 = self.add_match(
            tid, admin, t1, t3, courtId=court_b, scheduledAt="10:00", roundName="Bán kết 2"
        )
        match3 = self.add_match(
            tid, admin, t3, t4, courtId=court_a, scheduledAt="12:00", roundName="Tranh ba"
        )

        session = self.create_tournament_live(club["id"], admin, match1["id"])
        live = session["live"]
        self.assertEqual(live["courtName"], "Sân A")

        # Another match sharing a team cannot go live at the same time
        status, team_conflict, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": match2["id"]},
            headers=admin,
        )
        self.assertEqual(status, 409, team_conflict)
        self.assertIn("Trùng đội", team_conflict["error"])

        # Another match on the same court cannot go live at the same time
        status, court_conflict, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": match3["id"]},
            headers=admin,
        )
        self.assertEqual(status, 409, court_conflict)
        self.assertIn("Trùng sân", court_conflict["error"])

        # Renaming the court updates the live snapshot
        status, renamed, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}",
            body={
                "courts": [
                    {"id": court_a, "name": "Sân Trung tâm"},
                    {"id": court_b, "name": "Sân B"},
                ]
            },
            headers=admin,
        )
        self.assertEqual(status, 200, renamed)
        status, live_detail, _ = self.api("GET", f"/api/live/{live['id']}", headers=admin)
        self.assertEqual(status, 200, live_detail)
        self.assertEqual(live_detail["courtName"], "Sân Trung tâm")

        # Moving the live match to another court updates the live snapshot
        status, moved, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match1['id']}",
            body={"courtId": court_b},
            headers=admin,
        )
        self.assertEqual(status, 200, moved)
        self.assertEqual(moved["courtName"], "Sân B")
        status, live_detail, _ = self.api("GET", f"/api/live/{live['id']}", headers=admin)
        self.assertEqual(status, 200, live_detail)
        self.assertEqual(live_detail["courtName"], "Sân B")

        # Referee workspace exposes court info for each match
        status, invite, _ = self.api(
            "POST", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, invite)
        phone = "09" + str(uuid.uuid4().int)[:8]
        status, reg, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Trọng Tài Sân",
                "phone": phone,
                "password": "Secret123",
                "inviteToken": invite["token"],
            },
        )
        self.assertEqual(status, 201, reg)
        referee_headers = {"X-Referee-Session": reg["token"]}
        status, workspace, _ = self.api(
            "GET", f"/api/referee/tournaments/{tid}", headers=referee_headers
        )
        self.assertEqual(status, 200, workspace)
        ws_matches = {row["id"]: row for row in workspace["matches"]}
        self.assertEqual(ws_matches[match1["id"]]["courtId"], court_b)
        self.assertEqual(ws_matches[match1["id"]]["courtName"], "Sân B")
        self.assertEqual(ws_matches[match1["id"]]["scheduledAt"], "08:00")
        self.assertEqual(ws_matches[match2["id"]]["courtName"], "Sân B")
        self.assertEqual(
            [court["name"] for court in workspace["courts"]],
            ["Sân Trung tâm", "Sân B"],
        )


class RefereeScheduleConflictTests(LiveBase):
    def test_referee_same_time_conflict_and_workspace_category(self):
        club, admin = self.make_club(suffix="refconf")
        status, tournament, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/tournaments",
            body={
                "name": "Giải trùng trọng tài",
                "startDate": "2026-01-01",
                "endDate": "2026-01-02",
                "courts": [{"name": "Sân A"}, {"name": "Sân B"}],
                "categories": [
                    {
                        "name": "Đôi nam",
                        "format": "knockout",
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
                    },
                ],
            },
            headers=admin,
        )
        self.assertEqual(status, 201, tournament)
        tid = tournament["id"]
        court_a = tournament["courts"][0]["id"]
        court_b = tournament["courts"][1]["id"]
        self.start_tournament(tid, admin)

        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(status, 200, detail)
        male_cat = next(c for c in detail["categories"] if c["name"] == "Đôi nam")
        mixed_cat = next(c for c in detail["categories"] if c["name"] == "Đôi nam nữ")
        male_group = next(g for g in detail["groups"] if g["categoryId"] == male_cat["id"])
        mixed_group = next(g for g in detail["groups"] if g["categoryId"] == mixed_cat["id"])

        def make_guest_team(name, category_id, group_id):
            status, team, _ = self.api(
                "POST",
                f"/api/tournaments/{tid}/teams",
                body={
                    "name": name,
                    "categoryId": category_id,
                    "groupId": group_id,
                    "player1Name": f"{name} 1",
                    "player2Name": f"{name} 2",
                },
                headers=admin,
            )
            self.assertEqual(status, 201, team)
            return team

        male_a = make_guest_team("Nam A", male_cat["id"], male_group["id"])
        male_b = make_guest_team("Nam B", male_cat["id"], male_group["id"])
        mixed_a = make_guest_team("Nam Nữ A", mixed_cat["id"], mixed_group["id"])
        mixed_b = make_guest_team("Nam Nữ B", mixed_cat["id"], mixed_group["id"])

        match_male = self.add_match(
            tid,
            admin,
            male_a["id"],
            male_b["id"],
            categoryId=male_cat["id"],
            groupId=male_group["id"],
            stage="group",
            roundName="Bảng A - Lượt 1",
            courtId=court_a,
            scheduledAt="08:00",
        )
        match_mixed = self.add_match(
            tid,
            admin,
            mixed_a["id"],
            mixed_b["id"],
            categoryId=mixed_cat["id"],
            groupId=mixed_group["id"],
            stage="group",
            roundName="Bảng A - Lượt 1",
            courtId=court_b,
            scheduledAt="08:00",
        )

        status, invite, _ = self.api(
            "POST", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, invite)
        phone = "09" + str(uuid.uuid4().int)[:8]
        status, reg, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Trọng Tài Trùng Giờ",
                "phone": phone,
                "password": "Secret123",
                "inviteToken": invite["token"],
            },
        )
        self.assertEqual(status, 201, reg)
        referee_id = reg["referee"]["id"]
        referee_headers = {"X-Referee-Session": reg["token"]}

        # First assignment succeeds, second match at the same time is blocked.
        status, first_assign, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match_male['id']}/referee",
            body={"refereeId": referee_id},
            headers=admin,
        )
        self.assertEqual(status, 200, first_assign)
        status, conflict_assign, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match_mixed['id']}/referee",
            body={"refereeId": referee_id},
            headers=admin,
        )
        self.assertEqual(status, 400, conflict_assign)
        self.assertIn("Trùng trọng tài", conflict_assign["error"])
        self.assertIn("Trọng Tài Trùng Giờ", conflict_assign["error"])

        # Moving the second match away allows assigning the same referee.
        status, moved, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match_mixed['id']}",
            body={"scheduledAt": "12:00"},
            headers=admin,
        )
        self.assertEqual(status, 200, moved)
        status, second_assign, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match_mixed['id']}/referee",
            body={"refereeId": referee_id},
            headers=admin,
        )
        self.assertEqual(status, 200, second_assign)

        # Rescheduling one match into the other's time is blocked for the referee.
        status, reschedule_conflict, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match_male['id']}",
            body={"scheduledAt": "12:05"},
            headers=admin,
        )
        self.assertEqual(status, 400, reschedule_conflict)
        self.assertIn("Trùng trọng tài", reschedule_conflict["error"])
        self.assertIn("Trọng Tài Trùng Giờ", reschedule_conflict["error"])

        # Referee workspace includes the category for each match card.
        status, workspace, _ = self.api(
            "GET", f"/api/referee/tournaments/{tid}", headers=referee_headers
        )
        self.assertEqual(status, 200, workspace)
        ws_matches = {row["id"]: row for row in workspace["matches"]}
        self.assertEqual(ws_matches[match_male["id"]]["categoryId"], male_cat["id"])
        self.assertEqual(ws_matches[match_male["id"]]["categoryName"], "Đôi nam")
        self.assertEqual(ws_matches[match_mixed["id"]]["categoryId"], mixed_cat["id"])
        self.assertEqual(ws_matches[match_mixed["id"]]["categoryName"], "Đôi nam nữ")
        self.assertEqual(ws_matches[match_male["id"]]["groupName"], male_group["name"])

        # Completed matches no longer block the referee from another match.
        status, scored, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match_male['id']}",
            body={"score": "21-15", "winnerTeamId": male_a["id"]},
            headers=admin,
        )
        self.assertEqual(status, 200, scored)
        status, parallel, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match_mixed['id']}",
            body={"scheduledAt": "08:00"},
            headers=admin,
        )
        self.assertEqual(status, 200, parallel)


class PreStartPreparationTests(LiveBase):
    def test_future_tournament_allows_prep_and_blocks_play(self):
        suffix = uuid.uuid4().hex[:6]
        club, admin = self.make_club(suffix=suffix)
        tournament = self.make_tournament(
            club["id"],
            admin,
            startDate="2099-01-01",
            endDate="2099-01-02",
            courts=[{"name": "Sân Chuẩn Bị"}, {"name": "Sân Dự Phòng"}],
        )
        tid = tournament["id"]
        court_a = tournament["courts"][0]["id"]
        court_b = tournament["courts"][1]["id"]
        t1 = self.add_team(tid, admin, "Đội Chuẩn Bị A")
        t2 = self.add_team(tid, admin, "Đội Chuẩn Bị B")
        match = self.add_match(
            tid, admin, t1["id"], t2["id"], stage="group", roundName="Vòng bảng"
        )

        status, detail, _ = self.api("GET", f"/api/tournaments/{tid}", headers=admin)
        self.assertEqual(status, 200, detail)
        self.assertIn(detail["tournament"]["status"], ("scheduled", "draft"))

        # Prep: assign court + expected time before the tournament starts
        status, moved, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match['id']}",
            body={"courtId": court_a, "scheduledAt": "08:00"},
            headers=admin,
        )
        self.assertEqual(status, 200, moved)
        self.assertEqual(moved["courtId"], court_a)
        self.assertEqual(moved["courtName"], "Sân Chuẩn Bị")
        self.assertEqual(moved["scheduledAt"], "08:00")

        # Prep: invite + assign referee before the tournament starts
        status, invite, _ = self.api(
            "POST", f"/api/tournaments/{tid}/referee-invite", headers=admin
        )
        self.assertEqual(status, 200, invite)
        phone = "09" + str(uuid.uuid4().int)[:8]
        status, reg, _ = self.api(
            "POST",
            "/api/referee/register",
            body={
                "fullName": "Trọng Tài Chuẩn Bị",
                "phone": phone,
                "password": "Secret123",
                "inviteToken": invite["token"],
            },
        )
        self.assertEqual(status, 201, reg)
        referee_id = reg["referee"]["id"]
        status, assigned, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match['id']}/referee",
            body={"refereeId": referee_id},
            headers=admin,
        )
        self.assertEqual(status, 200, assigned)
        self.assertEqual(assigned["refereeId"], referee_id)

        # Prep: reschedule to another court/time before start
        status, moved2, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match['id']}",
            body={"courtId": court_b, "scheduledAt": "09:30"},
            headers=admin,
        )
        self.assertEqual(status, 200, moved2)
        self.assertEqual(moved2["courtName"], "Sân Dự Phòng")
        self.assertEqual(moved2["scheduledAt"], "09:30")

        # Starting early is refused with guidance that prep is still allowed
        status, early, _ = self.api(
            "POST", f"/api/tournaments/{tid}/start", headers=admin
        )
        self.assertEqual(status, 400, early)
        self.assertIn("chưa đến ngày bắt đầu", early["error"])
        self.assertIn("xếp trận vào sân", early["error"])

        # Play actions stay locked until the tournament is started
        status, scored, _ = self.api(
            "PUT",
            f"/api/tournaments/{tid}/matches/{match['id']}",
            body={"score": "21-15, 21-18"},
            headers=admin,
        )
        self.assertEqual(status, 400, scored)
        self.assertIn("chưa bắt đầu", scored["error"])
        status, reset, _ = self.api(
            "DELETE",
            f"/api/tournaments/{tid}/matches/{match['id']}/result",
            headers=admin,
        )
        self.assertEqual(status, 400, reset)
        self.assertIn("chưa bắt đầu", reset["error"])
        status, live, _ = self.api(
            "POST",
            f"/api/clubs/{club['id']}/live",
            body={"kind": "tournament", "tournamentMatchId": match["id"]},
            headers=admin,
        )
        self.assertEqual(status, 400, live)
        self.assertIn("chưa bắt đầu", live["error"])


if __name__ == "__main__":
    import unittest

    unittest.main()
