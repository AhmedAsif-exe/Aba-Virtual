import * as React from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import DownloadIcon from "@mui/icons-material/Download";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import PrintIcon from "@mui/icons-material/Print";
import { toast } from "react-toastify";

import { PageHeading, PortalContainer, PortalLoading } from "../PortalShared";
import { usePlan } from "../PlanNotices";
import { apiError, formatDate, reportsApi, toDateInput } from "../portalApi";
import ReportDocument from "./ReportDocument";
import { EmailStatusChip, resendReport } from "./ReportsTable";

/** The saved report in the form's own layout (dates as YYYY-MM-DD). */
const asValues = (r) => ({ ...r, observationDate: toDateInput(r.observationDate), signatureDate: toDateInput(r.signatureDate) });

/** /portal/reports/:reportId: one submitted report, its PDF and email status. */
export default function ObservationReportView() {
  const { reportId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { canWrite } = usePlan();
  const [report, setReport] = React.useState(null);
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => {
    reportsApi
      .get(reportId)
      .then((res) => setReport(res.data.report))
      .catch((err) => {
        toast.error(apiError(err, "Could not load the report"));
        navigate("/portal/reports", { replace: true });
      });
  }, [reportId, navigate]);

  if (!report) return <PortalLoading />;

  const resend = async () => {
    setSending(true);
    const updated = await resendReport(report);
    setSending(false);
    if (updated) setReport(updated);
  };

  const { email = {} } = report;
  const statusText = {
    sent: `Emailed to ${email.recipients?.join(", ")} on ${formatDate(email.sentAt)}.`,
    failed: email.error || "The email couldn't be sent.",
    not_configured: email.error || "Email delivery isn't set up yet.",
    pending: "Sending…",
  }[email.status];

  return (
    <PortalContainer sx={{ maxWidth: 900 }}>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/portal/reports")}
        sx={{ alignSelf: "flex-start", textTransform: "none", "@media print": { display: "none" } }}
      >
        All reports
      </Button>
      <Box sx={{ "@media print": { display: "none" } }}>
        <PageHeading
          title={`Observation report: ${report.superviseeName}`}
          subtitle={`Observation on ${formatDate(report.observationDate)} · submitted ${formatDate(report.submittedAt)}`}
          action={
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button
                variant="contained"
                startIcon={<PictureAsPdfIcon />}
                href={reportsApi.pdfUrl(report._id)}
                target="_blank"
                rel="noopener noreferrer"
              >
                View PDF
              </Button>
              <Button variant="outlined" startIcon={<DownloadIcon />} href={reportsApi.pdfUrl(report._id, true)}>
                Download PDF
              </Button>
              <Button variant="outlined" startIcon={<PrintIcon />} onClick={() => window.print()}>
                Print
              </Button>
            </Stack>
          }
        />
        {location.state?.justSubmitted && (
          <Alert severity="success" sx={{ mt: 2 }}>
            Report submitted. It's saved in your observation reports.
          </Alert>
        )}
        <Alert
          severity={email.status === "sent" ? "success" : email.status === "failed" ? "error" : "warning"}
          icon={false}
          sx={{ mt: 2, alignItems: "center" }}
          action={
            canWrite &&
            email.status !== "sent" && (
              <Button color="inherit" size="small" onClick={resend} disabled={sending}>
                {sending ? "Sending…" : email.status === "failed" ? "Retry" : "Send now"}
              </Button>
            )
          }
        >
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
            <EmailStatusChip email={email} />
            <Typography variant="body2">{statusText}</Typography>
          </Box>
        </Alert>
      </Box>

      <ReportDocument values={asValues(report)} />
    </PortalContainer>
  );
}
