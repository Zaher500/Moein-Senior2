from django.urls import path

from .views import (
    DeleteLectureChunksView,
    HealthCheckView,
    IngestLectureView,
    ListLecturesView,
    RetrieveContextView,
)


urlpatterns = [
    path("health/", HealthCheckView.as_view(), name="rag-health"),
    path("retrieve/", RetrieveContextView.as_view(), name="rag-retrieve"),
    path("ingest/", IngestLectureView.as_view(), name="rag-ingest"),
    path("lectures/", ListLecturesView.as_view(), name="rag-list-lectures"),
    path(
        "lectures/delete/",
        DeleteLectureChunksView.as_view(),
        name="rag-delete-lecture-chunks",
    ),
]
