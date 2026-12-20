"""Delete RAG chunks whose lecture no longer exists in Course.

Usage: python manage.py cleanup_rag_orphans [--delete] [--max-delete N]
Without --delete it only lists the orphans (dry run).
"""
import uuid
from collections import defaultdict

from django.core.management.base import BaseCommand, CommandError
from django.db import connections

from Course.models import Lecture
from Course.services.rag_client import (
    RAGClientError,
    delete_lecture_chunks,
    list_rag_lectures,
)

DEFAULT_MAX_DELETE = 5


def canonical_uuid(value):
    """Return str(uuid) for a UUID string, or None if it is not a UUID."""
    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, TypeError):
        return None


def find_orphans(rag_lectures, existing_ids):
    """Split RAG lectures that are missing from Course into (orphans, skipped).

    skipped: entries whose ids are not UUIDs; the RAG delete endpoint rejects them.
    """
    orphans, skipped = [], []

    for entry in rag_lectures:
        lecture_id = canonical_uuid(entry["lecture_id"])
        student_id = canonical_uuid(entry["student_id"])

        if lecture_id in existing_ids:
            continue
        if lecture_id is None or student_id is None:
            skipped.append(entry)
        else:
            orphans.append({**entry, "student_id": student_id, "lecture_id": lecture_id})

    return orphans, skipped


class Command(BaseCommand):
    help = "Delete RAG chunks whose lecture no longer exists in Course."

    def add_arguments(self, parser):
        parser.add_argument(
            "--delete",
            action="store_true",
            help="Delete the orphans. Without it, only list them (dry run).",
        )
        parser.add_argument(
            "--max-delete",
            type=int,
            default=DEFAULT_MAX_DELETE,
            help="Refuse to delete when there are more orphan lectures than this.",
        )

    def handle(self, *args, **options):
        self._print_database()
        existing_ids = {
            str(lecture_id)
            for lecture_id in Lecture.objects.values_list("lecture_id", flat=True)
        }
        if not existing_ids:
            raise CommandError(
                "Course has no lectures; refusing to run (wrong database?)."
            )

        try:
            rag_lectures = list_rag_lectures()
        except RAGClientError as e:
            raise CommandError(str(e)) from e

        orphans, skipped = find_orphans(rag_lectures, existing_ids)
        self._report(orphans, skipped)

        if not options["delete"]:
            self.stdout.write("Dry run: nothing deleted. Use --delete to delete.")
            return
        if len(orphans) > options["max_delete"]:
            raise CommandError(
                f"{len(orphans)} orphan lectures exceed --max-delete "
                f"{options['max_delete']}; nothing deleted. "
                "Check that the database above is the right one."
            )
        if orphans:
            self._delete(orphans)

    def _print_database(self):
        db = connections[Lecture.objects.db].settings_dict
        self.stdout.write(f"Course database: {db['ENGINE']} / {db['NAME']}")

    def _report(self, orphans, skipped):
        for entry in orphans:
            self.stdout.write(
                f"orphan student={entry['student_id']} "
                f"lecture={entry['lecture_id']} chunks={entry['chunk_count']}"
            )
        for entry in skipped:
            self.stdout.write(
                f"skipped, not a UUID: student={entry['student_id']} "
                f"lecture={entry['lecture_id']} chunks={entry['chunk_count']}"
            )

        chunks = sum(entry["chunk_count"] for entry in orphans)
        self.stdout.write(
            f"{len(orphans)} orphan lecture(s), {chunks} chunk(s); "
            f"{len(skipped)} skipped."
        )

    def _delete(self, orphans):
        by_student = defaultdict(list)
        for entry in orphans:
            by_student[entry["student_id"]].append(entry["lecture_id"])

        failed = 0
        for student_id, lecture_ids in by_student.items():
            try:
                deleted = delete_lecture_chunks(student_id, lecture_ids)
                self.stdout.write(f"Deleted {deleted} chunk(s) for student {student_id}.")
            except RAGClientError as e:
                failed += 1
                self.stderr.write(f"Delete failed for student {student_id}: {e}")

        if failed:
            raise CommandError(f"Delete failed for {failed} student(s).")
