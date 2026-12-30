import time
import logging

from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError


logger = logging.getLogger(__name__)


class Command(BaseCommand):

    help = "Automatically recover and republish study plan jobs"

    def add_arguments(self, parser):
        parser.add_argument(
            "--interval",
            type=int,
            default=60
        )

        parser.add_argument(
            "--once",
            action="store_true"
        )

        parser.add_argument(
            "--apply",
            action="store_true"
        )

    def handle(self, *args, **options):

        interval = options["interval"]
        apply = options["apply"]
        once = options["once"]

        if interval <= 0:
            raise CommandError("Interval must be positive")

        self.stdout.write("Study Plan Recovery started")

        try:
            while True:

                failed = False

                for command_name in (
                    "recover_study_plan_jobs",
                    "republish_study_plan_jobs"
                ):
                    try:
                        call_command(
                            command_name,
                            apply=apply
                        )

                    except Exception:
                        failed = True

                        logger.exception(
                            "Recovery command failed: %s",
                            command_name
                        )

                if once:
                    if failed:
                        raise CommandError("Recovery cycle failed")
                    break

                time.sleep(interval)

        except KeyboardInterrupt:
            self.stdout.write("Study Plan Recovery stopped")