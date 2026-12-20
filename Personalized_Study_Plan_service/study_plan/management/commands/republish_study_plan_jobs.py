
from datetime import datetime, timedelta, timezone

from django.core.management.base import BaseCommand

from study_plan.db.mongo import (
    study_plan_jobs_collection,
    mark_study_plan_job_queued,
)

from study_plan.messaging.producer import (
    publish_study_plan_job,
)


QUEUE_NAME = "study_plan_generation"


class Command(BaseCommand):
    help = "Republish pending study plan jobs to RabbitMQ"

    def add_arguments(self, parser):
        parser.add_argument(
            "--apply",
            action="store_true",
            help="Publish jobs instead of previewing"
        )

    def handle(self, *args, **options):

        # Ignore very recent jobs.
        cutoff = datetime.now(timezone.utc) - timedelta(
            minutes=2
        )

        jobs = list(study_plan_jobs_collection.find(
            {
                "status": {
                    "$in": ["pending_publish", "retry_pending"]
                },
                "updated_at": {"$lte": cutoff}
            },
            {
                "_id": 0,
                "job_id": 1,
                "student_id": 1,
                "status": 1
            }
        ))

        self.stdout.write(
            f"Jobs Found: {len(jobs)}"
        )

        for job in jobs:
            job_id = job["job_id"]
            student_id = job["student_id"]

            if not options["apply"]:
                self.stdout.write(
                    f"Would republish: {job_id}"
                )
                continue

            try:
                published = publish_study_plan_job(
                    job_id,
                    queue_name=QUEUE_NAME
                )

                if not published:
                    self.stderr.write(
                        f"Publication not confirmed: {job_id}"
                    )
                    continue

                updated = mark_study_plan_job_queued(
                    job_id=job_id,
                    student_id=student_id
                )

                if updated is None:
                    self.stdout.write(
                        f"Published, status changed concurrently: {job_id}"
                    )
                else:
                    self.stdout.write(
                        f"Published and queued: {job_id}"
                    )

            except Exception as exc:
                self.stderr.write(
                    f"Republish failed for {job_id}: {type(exc).__name__}"
                )
