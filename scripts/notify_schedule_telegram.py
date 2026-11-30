"""Notify the configured group chats about new or updated timetable exceptions."""

import datetime as dt
import json
import os
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

from schedule_integrity import safe_lesson
from sync_schedule import GROUP_FEEDS

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / ".notification-state" / "schedule.json"


def clean(value):
    return " ".join(str(value or "").split())


def exceptions(snapshot, today):
    changes = {}
    for date, day in snapshot["days"].items():
        if date < today:
            continue
        for lesson in day["lessons"]:
            if lesson["status"] not in {"replacement", "cancellation"} or not safe_lesson(lesson):
                continue
            key = f'{date}|{lesson["lesson_number"]}|{lesson["subgroup"]}'
            fields = (
                "status", "subject", "teacher", "classroom", "auditorium",
                "original_subject", "original_teacher", "original_classroom", "note",
            )
            details = [clean(lesson.get(field)) for field in fields]
            if details not in changes.setdefault(key, []):
                changes[key].append(details)
    for values in changes.values():
        values.sort()
    return changes


def notification(group, key, details):
    date, pair, subgroup = key.split("|")
    title = f"Политешик · {group}\n{dt.date.fromisoformat(date):%d.%m.%Y}, пара {pair}"
    if subgroup != "0":
        title += f", подгруппа {subgroup}"
    lines = [title]
    for status, subject, teacher, room, auditorium, old_subject, old_teacher, old_room, note in details:
        if status == "cancellation":
            lines.append("❌ Отмена · " + (old_subject or subject))
        else:
            lines.append("🔄 Замена · " + " · ".join(filter(None, [subject, teacher, room or auditorium])))
        previous = " · ".join(filter(None, [old_subject, old_teacher, old_room]))
        if previous and status == "replacement":
            lines.append("Было: " + previous)
        if note:
            lines.append(note)
    return "\n".join(lines)[:3900]


def send(token, chat, message):
    payload = json.dumps({"chat_id": chat, "text": message}).encode()
    request = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data=payload, headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            accepted = json.load(response).get("ok") is True
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"Telegram HTTP {error.code}") from None
    except (OSError, ValueError):
        raise RuntimeError("Telegram did not confirm delivery") from None
    if not accepted:
        raise RuntimeError("Telegram did not accept the message")


def save(state):
    STATE.parent.mkdir(parents=True, exist_ok=True)
    temporary = STATE.with_suffix(".tmp")
    temporary.write_text(json.dumps(state, ensure_ascii=False, sort_keys=True), encoding="utf-8")
    temporary.replace(STATE)


def main():
    token = os.environ.get("POLITESHIK_TELEGRAM_TOKEN", "")
    raw_routes = os.environ.get("POLITESHIK_TELEGRAM_CHATS", "")
    if not token or not raw_routes:
        print("Telegram notifications are not configured.")
        return 0
    routes = json.loads(raw_routes)
    files = dict(GROUP_FEEDS)
    if not isinstance(routes, dict) or set(routes) - files.keys():
        raise ValueError("Telegram configuration contains an unknown group")
    chats = [str(value) for value in routes.values()]
    if any(not re.fullmatch(r"-[1-9]\d*", chat) for chat in chats) or len(set(chats)) != len(chats):
        raise ValueError("Each group must have its own numeric Telegram group or channel ID")

    today = dt.datetime.now(ZoneInfo("Europe/Moscow")).date().isoformat()
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.is_file() else {}
    failed = False
    for group, chat in routes.items():
        snapshot = json.loads((ROOT / "data" / files[group]).read_text(encoding="utf-8"))
        if snapshot.get("group") != group:
            raise ValueError("Group does not match the published schedule")
        if not snapshot.get("days"):
            continue
        current = exceptions(snapshot, today)
        if group not in state:
            state[group] = current
            save(state)
            continue
        previous = state[group]
        for key in list(previous):
            date = key.split("|", 1)[0]
            if date < today or (date in snapshot["days"] and key not in current):
                del previous[key]
        for key, details in sorted(current.items()):
            if previous.get(key) == details:
                continue
            try:
                send(token, chat, notification(group, key, details))
            except RuntimeError as error:
                print(f"{group}: {error}", file=sys.stderr)
                failed = True
                break
            previous[key] = details
            save(state)
        save(state)
    return int(failed)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError) as error:
        sys.exit(f"Schedule notifications stopped: {type(error).__name__}")
