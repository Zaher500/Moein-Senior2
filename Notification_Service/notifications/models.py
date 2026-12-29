from django.db import models


class FailedOTP(models.Model):
    email = models.EmailField()
    retry_count = models.PositiveSmallIntegerField()
    failure_reason = models.CharField(max_length=100)
    failed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-failed_at", "-id"]