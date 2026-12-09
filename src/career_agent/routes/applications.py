"""Applications: the postings followed or applied to."""

from fastapi import APIRouter, HTTPException, Response

from .. import applications, db, export, job_link
from ..i18n import t
from ..workers import chatter

router = APIRouter()


@router.get("/api/applications")
def applications_list():
    """Every application, newest first, with its events and its posting's last score."""
    return applications.all_()


@router.get("/api/applications/selection")
def applications_selection():
    """The selection before applying: the postings opened (when, first scored when, the latest
    decision) and the ones hidden (when). Joined with the applications by the page."""
    return db.selection()


@router.post("/api/applications/export")
def applications_export(body: export.ExportRequest):
    """The applications asked for as an Excel or CSV file, with the columns in the order given."""
    try:
        data, name, media = export.build(body)
    except export.EmptyExport as e:
        raise HTTPException(404, t("export_empty")) from e
    return Response(
        data,
        media_type=media,
        headers={"Content-Disposition": export.content_disposition(name)},
    )


@router.post("/api/applications")
def applications_add(body: applications.NewApplication):
    """Track a posting; `created` is False when it was already tracked (that one comes back)."""
    try:
        app_, created = applications.add(body)
    except job_link.LinkError as e:
        raise HTTPException(e.status, str(e)) from e
    except applications.DateError as e:
        raise HTTPException(422, t(e.key)) from e
    return {"application": app_, "created": created}


@router.patch("/api/applications/{app_id}")
def applications_update(app_id: int, body: applications.ApplicationPatch):
    app_ = applications.update(app_id, body)
    if app_ is None:
        raise HTTPException(404, t("application_not_found"))
    return app_


@router.patch("/api/applications/{app_id}/events/{event_id}")
def applications_move_event(app_id: int, event_id: int, body: applications.EventPatch):
    """Date a status of the history again (between the statuses around it, never ahead)."""
    try:
        app_ = applications.move_event(app_id, event_id, body.at)
    except applications.DateError as e:
        raise HTTPException(422, t(e.key)) from e
    if app_ is None:
        raise HTTPException(404, t("application_not_found"))
    return app_


@router.delete("/api/applications/{app_id}/events/{event_id}")
def applications_remove_event(app_id: int, event_id: int):
    """Take a status out of the history (one set by mistake); never the only one."""
    try:
        app_ = applications.remove_event(app_id, event_id)
    except applications.DateError as e:
        raise HTTPException(422, t(e.key)) from e
    if app_ is None:
        raise HTTPException(404, t("application_not_found"))
    return app_


@router.delete("/api/applications/{app_id}")
def applications_delete(app_id: int):
    if applications.get(app_id) is None:
        raise HTTPException(404, t("application_not_found"))
    chatter.stop(f"application:{app_id}")  # its own conversation goes with it
    if not applications.delete(app_id):
        raise HTTPException(404, t("application_not_found"))
    return {"ok": True}
