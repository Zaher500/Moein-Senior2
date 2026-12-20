
from datetime import datetime, timezone

from django.core.management.base import BaseCommand

from study_plan.db.mongo import (
    study_plan_jobs_collection,
    recover_expired_study_plan_job,
)


class Command(BaseCommand):
    help = "Recover study plan jobs with expired leases"

    def add_arguments(self, parser):
        parser.add_argument(
            "--apply",
            action="store_true",
            help="Apply recovery instead of previewing"
        )

    def handle(self, *args, **options):
        now = datetime.now(timezone.utc)

        expired_jobs = list(
            study_plan_jobs_collection.find(
                {
                    "status": "processing",
                    "lease_expires_at": {"$lte": now}
                },
                {
                    "_id": 0,
                    "job_id": 1
                }
            )
        )

        self.stdout.write(
            f"Expired Jobs Found: {len(expired_jobs)}"
        )

        for job in expired_jobs:
            job_id = job["job_id"]

            if not options["apply"]:
                self.stdout.write(
                    f"Would recover: {job_id}"
                )
                continue

            result = recover_expired_study_plan_job(
                job_id=job_id,
                max_attempts=3
            )

            if result:
                self.stdout.write(
                    f"Recovered {job_id}: {result['status']}"
                )
            else:
                self.stdout.write(
                    f"Skipped {job_id}"
                )
