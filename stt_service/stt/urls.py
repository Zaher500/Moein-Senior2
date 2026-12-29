from django.urls import path
from .views import delete_job_view, upload_audio_view,get_transcript_status_view, get_summary_view,get_jobs_view

urlpatterns = [

    path('upload/', upload_audio_view, name='upload-audio'),
    path("stt-status/<str:job_id>/", get_transcript_status_view, name="stt_status"),
    path("summary/<str:job_id>/", get_summary_view, name="get_summary"),
    path("jobs/", get_jobs_view, name="get_jobs"),
    path("jobs/<str:job_id>/",delete_job_view,name="delete_stt_job"),
]