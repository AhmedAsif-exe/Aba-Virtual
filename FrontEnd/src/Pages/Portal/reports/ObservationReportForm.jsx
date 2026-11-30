import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { toast } from "react-toastify";

import { PageHeading, PortalContainer, PortalLoading } from "../PortalShared";
import { SupervisorPlanBanner, usePlan } from "../PlanNotices";
import { apiError, reportsApi, supervisorApi } from "../portalApi";
import ReportDocument from "./ReportDocument";
import { RECIPIENT_LABEL, newSubmissionKey, todayInput } from "./reportOptions";

const EMPTY = {
  superviseeName: "",
  credential: "",
  registryNumber: "",
  observationDate: "",
  startTime: "",
  endTime: "",
  dataCollection: [],
  promptingComments: "",
  reinforcingComments: "",
  programImplementationComments: "",
  ethics: [],
  ethicsComments: "",
  behaviorManagementComments: "",
  additionalComments: "",
  supervisorSignature: "",
  signatureDate: "",
};

/** The same rules as the server (Services/observationReports.js), checked first here. */
function validate(v, superviseeId) {
  const e = {};
  const today = todayInput();
  if (!superviseeId) e.superviseeId = "Choose the supervisee";
  if (!v.superviseeName.trim()) e.superviseeName = "Full name is required";
  if (!v.observationDate) e.observationDate = "Date of observation is required";
  else if (v.observationDate > today) e.observationDate = "The observation date can't be in the future";
  if (!v.startTime) e.startTime = "Start time is required";
  if (!v.endTime) e.endTime = "End time is required";
  else if (v.startTime && v.endTime <= v.startTime) e.endTime = "The end time must be after the start time";
  if (!v.supervisorSignature.trim()) e.supervisorSignature = "Supervisor signature is required";
  if (!v.signatureDate) e.signatureDate = "Signature date is required";
  else if (v.signatureDate > today) e.signatureDate = "The signature date can't be in the future";
  else if (v.observationDate && v.signatureDate < v.observationDate) {
    e.signatureDate = "The signature date can't be before the observation";
  }
  return e;
}

// The order fields appear in, for moving to the first problem.
const FIELD_ORDER = [
  "superviseeId", "superviseeName", "credential", "registryNumber", "observationDate", "startTime", "endTime",
  "dataCollection", "promptingComments", "reinforcingComments", "programImplementationComments", "ethics",
  "ethicsComments", "behaviorManagementComments", "additionalComments", "supervisorSignature", "signatureDate",
];

/**
 * /portal/reports/new[?supervisee=<id>]: fill in an Observation Supervision
 * Report. The form is the template itself, two pages; Submit saves it and
 * emails the PDF to whoever the report setting names.
 */
export default function ObservationReportForm() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { canWrite } = usePlan();
  const [supervisees, setSupervisees] = React.useState(null);
  const [superviseeId, setSuperviseeId] = React.useState(params.get("supervisee") || "");
  const [values, setValues] = React.useState({ ...EMPTY, observationDate: todayInput(), signatureDate: todayInput() });
  const [errors, setErrors] = React.useState({});
  const [emailTo, setEmailTo] = React.useState(undefined);
  const [submitting, setSubmitting] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  // One key per filled-in form: submitting twice can't file two reports.
  const submissionKey = React.useRef(newSubmissionKey());

  React.useEffect(() => {
    supervisorApi
      .listSupervisees()
      .then((res) => setSupervisees(res.data.supervisees || []))
      .catch((err) => {
        toast.error(apiError(err, "Could not load supervisees"));
        setSupervisees([]);
      });
    reportsApi
      .settings()
      .then((res) => setEmailTo(res.data.emailTo))
      .catch(() => setEmailTo(null));
  }, []);

  // Picking a supervisee fills in their name, and their credential and
  // registry number from their last report, unless already typed.
  React.useEffect(() => {
    if (!superviseeId || !supervisees) return undefined;
    const person = supervisees.find((p) => p._id === superviseeId);
    if (!person) return undefined;
    let active = true;
    setValues((v) => ({ ...v, superviseeName: v.superviseeName && dirty ? v.superviseeName : person.name }));
    reportsApi
      .list(superviseeId)
      .then((res) => {
        const last = res.data.reports?.[0];
        if (!active || !last) return;
        setValues((v) => ({
          ...v,
          credential: v.credential || last.credential || "",
          registryNumber: v.registryNumber || last.registryNumber || "",
        }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [superviseeId, supervisees]);

  // Leaving with unsaved work asks first.
  React.useEffect(() => {
    if (!dirty || submitting) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, submitting]);

  const change = (field, value) => {
    setValues((v) => ({ ...v, [field]: value }));
    setDirty(true);
    if (errors[field]) setErrors(({ [field]: _gone, ...rest }) => rest);
  };

  const focusFirst = (errs) => {
    const first = FIELD_ORDER.find((f) => errs[f]);
    const el = first && document.getElementById(first === "superviseeId" ? "osr-supervisee" : `osr-${first}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.focus({ preventScroll: true });
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    const errs = validate(values, superviseeId);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error("Please check the highlighted fields");
      focusFirst(errs);
      return;
    }
    setSubmitting(true);
    try {
      const res = await reportsApi.create({ ...values, superviseeId, submissionKey: submissionKey.current });
      const { report } = res.data;
      setDirty(false);
      const status = report.email?.status;
      if (status === "sent") toast.success("Report submitted and emailed");
      else if (status === "failed") toast.warning("Report saved, but the email couldn't be sent. You can retry from the report.");
      else toast.success("Report submitted and saved");
      navigate(`/portal/reports/${report._id}`, { replace: true, state: { justSubmitted: true } });
    } catch (err) {
      const serverErrors = err?.response?.data?.errors;
      if (serverErrors) {
        setErrors(serverErrors);
        focusFirst(serverErrors);
      }
      toast.error(apiError(err, "Could not submit the report"));
      setSubmitting(false);
    }
  };

  if (!supervisees) return <PortalLoading />;
  const active = supervisees.filter((p) => !p.archivedAt || p._id === superviseeId);

  return (
    <PortalContainer sx={{ maxWidth: 900 }}>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate(-1)}
        sx={{ alignSelf: "flex-start", textTransform: "none" }}
      >
        Back
      </Button>
      <PageHeading
        title="New observation report"
        subtitle="Fill in the form as you would the paper copy. Fields marked * are required."
      />
      <SupervisorPlanBanner />

      <Box component="form" onSubmit={submit} noValidate sx={{ display: "grid", gap: 2.5 }}>
        <TextField
          id="osr-supervisee"
          select
          label="Supervisee"
          value={superviseeId}
          onChange={(e) => {
            setSuperviseeId(e.target.value);
            setErrors(({ superviseeId: _gone, ...rest }) => rest);
          }}
          error={Boolean(errors.superviseeId)}
          helperText={errors.superviseeId || "Who the report is about"}
          sx={{ maxWidth: 420 }}
          required
        >
          {active.length === 0 && (
            <MenuItem value="" disabled>
              No supervisees yet
            </MenuItem>
          )}
          {active.map((p) => (
            <MenuItem key={p._id} value={p._id}>
              {p.name}
            </MenuItem>
          ))}
        </TextField>

        {emailTo !== undefined && (
          <Alert severity={emailTo ? "info" : "warning"}>
            {emailTo
              ? `When you submit, the report is saved and its PDF is emailed to ${RECIPIENT_LABEL[emailTo]}.`
              : "When you submit, the report is saved and you can download its PDF. Emailing it isn't switched on yet."}
          </Alert>
        )}

        <ReportDocument values={values} onChange={change} errors={errors} />

        <Box
          sx={{
            display: "flex",
            gap: 1.5,
            justifyContent: "flex-end",
            flexWrap: "wrap",
            position: "sticky",
            bottom: 0,
            py: 1.5,
            bgcolor: "background.default",
            borderTop: 1,
            borderColor: "divider",
            zIndex: 2,
          }}
        >
          <Button onClick={() => navigate(-1)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={submitting || !canWrite}
            startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : null}
          >
            {submitting ? "Submitting…" : "Submit report"}
          </Button>
        </Box>
      </Box>
    </PortalContainer>
  );
}
