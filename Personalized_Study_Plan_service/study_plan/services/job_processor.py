from study_plan.db.mongo import get_extracted_text

from study_plan.services.lecture_analyzer import (
    analyze_lecture_with_gemini
)

from study_plan.services.plan_generator import (
    prepare_multi_course_plan
)

from study_plan.services.scheduler import (
    generate_multi_course_schedule
)


def generate_schedule_from_job(job):
    """
    Generate a study schedule from verified
    job parameters.

    Does not save the plan or change job status.
    """

    student_id = job["student_id"]
    parameters = job["generation_parameters"]

    prepared_courses = []

    for course in parameters["courses"]:

        analyzed_lectures = []

        for lecture_id in course["lecture_ids"]:

            extracted_text = get_extracted_text(
                lecture_id=lecture_id,
                student_id=student_id
            )

            if not extracted_text or not extracted_text.strip():
                raise ValueError(
                    f"Lecture text is not ready: {lecture_id}"
                )

            analysis = analyze_lecture_with_gemini(
                lecture_id=lecture_id,
                student_id=student_id
            )

            analyzed_lectures.append({
                "lecture_id": lecture_id,
                "topics": analysis["topics"]
            })

        prepared_courses.append({
            "course_id": course["course_id"],
            "course_name": course["course_name"],
            "exam_date": course["exam_date"],
            "knowledge_level": course["knowledge_level"],
            "lectures": analyzed_lectures
        })

    prepared = prepare_multi_course_plan(
        courses=prepared_courses,
        start_date=parameters["start_date"],
        daily_study_minutes=parameters["daily_study_minutes"]
    )

    if prepared["status"] == "insufficient_time":
        return {
            "status": "insufficient_time",
            "deadline_checks": prepared.get(
                "deadline_checks", []
            )
        }

    if prepared["status"] != "prepared":
        raise ValueError(
            "Unexpected plan preparation status"
        )

    schedule = generate_multi_course_schedule(
        prepared
    )

    if schedule.get("status") != "ready":
        raise ValueError(
            "Study plan schedule is not ready"
        )

    return schedule