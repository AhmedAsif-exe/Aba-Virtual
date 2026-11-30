import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { toast } from "react-toastify";

import AssignmentsSection from "./AssignmentsSection";
import HoursSection from "./HoursSection";
import MeetingsSection from "./MeetingsSection";
import PaymentsSection from "./PaymentsSection";
import ProgressSection from "./ProgressSection";
import ReportsSection from "./reports/ReportsSection";
import { PageHeading, PortalContainer, PortalLoading, SummaryCards } from "./PortalShared";
import { SupervisorPlanBanner, UpgradeDialog, UpgradeNotice, usePlan } from "./PlanNotices";
import {
  apiError,
  boardsApi,
  formatDate,
  spelledDate,
  supervisorApi,
  toDateInput,
} from "./portalApi";

/**
 * The supervisor's view of one supervisee: totals on top, then the two logs.
 *
 * The id in the URL is only ever honoured alongside her own supervisorId in
 * the server's query, so another supervisor's trainee returns a 404 here
 * rather than a record.
 */
export default function SuperviseeDetail() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [data, setData] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [editOpen, setEditOpen] = React.useState(false);
  const [tempPassword, setTempPassword] = React.useState(null);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [upgrade, setUpgrade] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const { canWrite, can } = usePlan();

  const loadDashboard = React.useCallback(async () => {
    try {
      const res = await supervisorApi.dashboard(id);
      setData(res.data);
    } catch (err) {
      if (err?.response?.status === 404) {
        toast.error("Supervisee not found");
        navigate("/portal/supervisees", { replace: true });
        return;
      }
      toast.error(apiError(err, "Could not load supervisee"));
    } finally {
      setLoading(false);
    }
  }, [id, navigate]);

  React.useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const hoursApi = React.useMemo(
    () => ({
      list: () => supervisorApi.listHours(id),
      add: (body) => supervisorApi.addHours(id, body),
      update: (entryId, body) => supervisorApi.updateHours(id, entryId, body),
      remove: (entryId) => supervisorApi.deleteHours(id, entryId),
    }),
    [id],
  );

  const meetingsApi = React.useMemo(
    () => ({
      list: () => supervisorApi.listMeetings(id),
      add: (body) => supervisorApi.addMeeting(id, body),
      update: (meetingId, body) => supervisorApi.updateMeeting(id, meetingId, body),
      remove: (meetingId) => supervisorApi.deleteMeeting(id, meetingId),
    }),
    [id],
  );

  const progressApi = React.useMemo(() => ({ load: () => supervisorApi.progress(id) }), [id]);

  const assignmentsApi = React.useMemo(
    () => ({
      list: () => supervisorApi.listAssignments(id),
      add: (body) => supervisorApi.addAssignment(id, body),
      update: (assignmentId, body) => supervisorApi.updateAssignment(id, assignmentId, body),
      remove: (assignmentId) => supervisorApi.deleteAssignment(id, assignmentId),
      upload: (assignmentId, files) => supervisorApi.uploadAttachments(id, assignmentId, files),
      removeAttachment: (assignmentId, attachmentId) =>
        supervisorApi.deleteAttachment(id, assignmentId, attachmentId),
      fileUrl: (assignmentId, attachmentId) =>
        supervisorApi.attachmentUrl(id, assignmentId, attachmentId),
    }),
    [id],
  );

  const paymentsApi = React.useMemo(
    () => ({
      list: () => supervisorApi.listPayments(id),
      set: (month, body) => supervisorApi.setPayment(id, month, body),
      remind: (month) => supervisorApi.remindPayment(id, month),
      clear: (month) => supervisorApi.clearPayment(id, month),
    }),
    [id],
  );

  const handleResetPassword = async () => {
    if (!window.confirm("Issue a new temporary password? Their current one stops working.")) {
      return;
    }
    try {
      const res = await supervisorApi.resetPassword(id);
      setTempPassword(res.data.tempPassword);
    } catch (err) {
      toast.error(apiError(err, "Could not reset password"));
    }
  };

  // Archive is allowed while read-only; restore needs a live pass and a free
  // slot. A refusal the plan can fix opens the upgrade notice.
  const toggleArchive = async () => {
    const archiving = !data.profile.archivedAt;
    if (
      archiving &&
      !window.confirm(
        `Archive ${data.profile.name}? They keep all their records and can still view them, but can't log hours. You can restore them later if a slot is free.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await (archiving ? supervisorApi.archive(id) : supervisorApi.restore(id));
      toast.success(archiving ? "Archived" : "Restored");
      loadDashboard();
    } catch (err) {
      if (err?.response?.data?.upgradeRequired) setUpgrade(err.response.data.message);
      else toast.error(apiError(err, archiving ? "Could not archive" : "Could not restore"));
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    try {
      await supervisorApi.exportOne(id);
    } catch (err) {
      toast.error(apiError(err, "Could not export"));
    }
  };

  if (loading) return <PortalLoading />;
  if (!data) return null;

  const { profile, summary } = data;

  return (
    <PortalContainer>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/portal/supervisees")}
        sx={{ alignSelf: "flex-start", textTransform: "none" }}
      >
        All supervisees
      </Button>

      <PageHeading
        title={
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
            <Avatar src={profile.pfp} />
            {profile.name}
          </Box>
        }
        subtitle={`${profile.email} · ${profile.board?.name || "No board"} · started ${formatDate(
          profile.supervisionStartDate,
        )}`}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="outlined" onClick={handleExport}>
              Export (CSV)
            </Button>
            <Button variant="outlined" onClick={handleResetPassword}>
              Reset password
            </Button>
            <Button
              variant="outlined"
              onClick={toggleArchive}
              disabled={busy || (Boolean(profile.archivedAt) && !canWrite)}
            >
              {profile.archivedAt ? "Restore" : "Archive"}
            </Button>
            <Button variant="contained" onClick={() => setEditOpen(true)} disabled={!canWrite}>
              Edit details
            </Button>
            <Button
              variant="outlined"
              color="error"
              onClick={() => setDeleteOpen(true)}
              disabled={!canWrite}
            >
              Delete
            </Button>
          </Stack>
        }
      />

      <SupervisorPlanBanner />
      {profile.archivedAt && (
        <Alert severity="info">
          Archived on {formatDate(profile.archivedAt)}. {profile.name.split(" ")[0]} keeps every
          record and can still view them, but can't log hours. Restore to make them active again.
        </Alert>
      )}

      <SummaryCards summary={summary} />
      {/* refreshKey: a new dashboard payload after any edit redraws the charts. */}
      <ProgressSection progressApi={progressApi} refreshKey={data} />

      {profile.supervisorNotes && (
        <Alert severity="info" icon={false}>
          <Typography variant="caption" sx={{ fontWeight: 600, display: "block" }}>
            Your private notes — not visible to {profile.name.split(" ")[0]}
          </Typography>
          <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
            {profile.supervisorNotes}
          </Typography>
        </Alert>
      )}

      <HoursSection hoursApi={hoursApi} canEdit={canWrite} onChanged={loadDashboard} />
      <MeetingsSection meetingsApi={meetingsApi} canEdit={canWrite} onChanged={loadDashboard} />
      <AssignmentsSection
        assignmentsApi={assignmentsApi}
        mode="supervisor"
        canEdit={canWrite}
        onChanged={loadDashboard}
      />
      <ReportsSection
        superviseeId={profile._id}
        firstName={profile.name.split(" ")[0]}
        canWrite={canWrite}
      />
      {can("payment_tracking") ? (
        <PaymentsSection
          paymentsApi={paymentsApi}
          mode="supervisor"
          canEdit={canWrite}
          startDate={profile.supervisionStartDate}
        />
      ) : (
        <Box>
          <Typography variant="h6" sx={{ mb: 1 }}>
            Supervision payments
          </Typography>
          <UpgradeNotice />
        </Box>
      )}

      {upgrade && <UpgradeDialog message={upgrade} onClose={() => setUpgrade(null)} />}

      {editOpen && (
        <EditSuperviseeDialog
          profile={profile}
          onClose={() => setEditOpen(false)}
          onSaved={() => {
            setEditOpen(false);
            loadDashboard();
          }}
        />
      )}

      {deleteOpen && (
        <DeleteSuperviseeDialog
          profile={profile}
          onClose={() => setDeleteOpen(false)}
          onDeleted={() => navigate("/portal/supervisees", { replace: true })}
        />
      )}

      {tempPassword && (
        <Dialog open onClose={() => setTempPassword(null)} fullWidth maxWidth="xs">
          <DialogTitle>New temporary password</DialogTitle>
          <DialogContent>
            <Alert severity="warning" sx={{ mb: 2 }}>
              Copy it now — it isn't stored and can't be shown again. They'll be
              asked to change it at their next sign-in.
            </Alert>
            <TextField
              value={tempPassword}
              InputProps={{ readOnly: true }}
              onFocus={(e) => e.target.select()}
              fullWidth
            />
          </DialogContent>
          <DialogActions>
            <Button variant="contained" onClick={() => setTempPassword(null)}>
              Done
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </PortalContainer>
  );
}

function EditSuperviseeDialog({ profile, onClose, onSaved }) {
  const [boards, setBoards] = React.useState([]);
  const [form, setForm] = React.useState({
    boardId: profile.board?._id || "",
    requiredTotalHours: String(profile.requiredTotalHours ?? ""),
    supervisionRatio: profile.supervisionRatio || "",
    supervisionStartDate: toDateInput(profile.supervisionStartDate),
    contactPhone: profile.contactPhone || "",
    status: profile.status,
    supervisorNotes: profile.supervisorNotes || "",
  });
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    // Retired boards included, so a supervisee already on one doesn't have
    // their board silently blanked when this form is saved.
    boardsApi
      .list(true)
      .then((res) => setBoards(res.data.boards || []))
      .catch((err) => toast.error(apiError(err, "Could not load boards")));
  }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await supervisorApi.updateSupervisee(profile._id, form);
      toast.success("Details updated");
      onSaved();
    } catch (err) {
      toast.error(apiError(err, "Could not update details"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Edit {profile.name}</DialogTitle>
      <Box component="form" onSubmit={handleSubmit}>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label="Certifying board"
              value={form.boardId}
              onChange={set("boardId")}
              fullWidth
            >
              {boards.map((board) => (
                <MenuItem key={board._id} value={board._id}>
                  {board.name}
                  {board.active ? "" : " (retired)"}
                </MenuItem>
              ))}
            </TextField>

            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label="Required total hours"
                type="number"
                value={form.requiredTotalHours}
                onChange={set("requiredTotalHours")}
                inputProps={{ min: 0 }}
                fullWidth
              />
              <TextField
                label="Supervision ratio"
                value={form.supervisionRatio}
                onChange={set("supervisionRatio")}
                placeholder="e.g. 5%"
                helperText="Reference only"
                fullWidth
              />
            </Stack>

            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label="Supervision start date"
                type="date"
                value={form.supervisionStartDate}
                onChange={set("supervisionStartDate")}
                InputLabelProps={{ shrink: true }}
                helperText={spelledDate(form.supervisionStartDate)}
                fullWidth
              />
              <TextField
                select
                label="Status"
                value={form.status}
                onChange={set("status")}
                fullWidth
              >
                <MenuItem value="active">Active</MenuItem>
                <MenuItem value="paused">Paused</MenuItem>
                <MenuItem value="completed">Completed</MenuItem>
              </TextField>
            </Stack>

            <TextField
              label="Phone"
              value={form.contactPhone}
              onChange={set("contactPhone")}
              fullWidth
            />

            <TextField
              label="Private notes"
              value={form.supervisorNotes}
              onChange={set("supervisorNotes")}
              helperText="Only you can see these"
              multiline
              minRows={3}
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/**
 * Irreversible, so the supervisor types the name to confirm — a stray click
 * can't wipe someone's hour log. Points to "Completed" as the gentler option
 * for a supervisee who has simply finished.
 */
function DeleteSuperviseeDialog({ profile, onClose, onDeleted }) {
  const [typed, setTyped] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const matches = typed.trim().toLowerCase() === (profile.name || "").trim().toLowerCase();

  const handleDelete = async () => {
    setBusy(true);
    try {
      await supervisorApi.deleteSupervisee(profile._id);
      toast.success(`${profile.name} deleted`);
      onDeleted();
    } catch (err) {
      toast.error(apiError(err, "Could not delete supervisee"));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Delete {profile.name}?</DialogTitle>
      <DialogContent>
        <Alert severity="error" sx={{ mb: 2 }}>
          This permanently deletes all of their hours, supervision meetings, assignments
          (including attached files) and payment records. It can't be undone.
        </Alert>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Their website login is kept, but they lose access to the portal. If they've only
          finished supervision, consider <strong>Edit details → Status: Completed</strong>{" "}
          instead, which keeps their record.
        </Typography>
        <TextField
          label={`Type "${profile.name}" to confirm`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoFocus
          fullWidth
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" color="error" onClick={handleDelete} disabled={!matches || busy}>
          {busy ? "Deleting…" : "Delete permanently"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
