"""Delete RAG chunks whose lecture no longer exists in Course.

Usage: python manage.py cleanup_rag_orphans [--dry-run]
"""
import uuid
from collections import defaultdict

from django.core.management.base import BaseCommand, CommandError

from Course.models import Lecture
from Course.services.rag_client import (
    RAGClientError,
    delete_lecture_chunks,
    list_rag_lectures,
)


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
            "--dry-run",
            action="store_true",
            help="Only list the orphans; delete nothing.",
        )

    def handle(self, *args, **options):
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

        if options["dry_run"]:
            self.stdout.write("Dry run: nothing deleted.")
        elif orphans:
            self._delete(orphans)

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
