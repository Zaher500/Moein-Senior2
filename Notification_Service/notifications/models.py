from django.db import models


class FailedOTP(models.Model):

    class Purpose(models.TextChoices):
        REGISTRATION = "REGISTRATION", "Registration"
        PASSWORD_RESET = "PASSWORD_RESET", "Password Reset"

    email = models.EmailField()

    purpose = models.CharField(
        max_length=20,
        choices=Purpose.choices,
        default=Purpose.REGISTRATION,
    )

    retry_count = models.PositiveSmallIntegerField()
    failure_reason = models.CharField(max_length=100)
    failed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-failed_at", "-id"]