import * as React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Link from "@mui/material/Link";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { toast } from "react-toastify";

import { apiError, formatDate, reportsApi } from "../portalApi";
import { EMAIL_STATUS, time12 } from "./reportOptions";

export function EmailStatusChip({ email }) {
  const status = EMAIL_STATUS[email?.status] || EMAIL_STATUS.pending;
  const chip = <Chip size="small" color={status.color} label={status.label} variant={email?.status === "sent" ? "filled" : "outlined"} />;
  const tip =
    email?.status === "sent"
      ? `Sent ${formatDate(email.sentAt)}`
      : email?.error || "";
  return tip ? <Tooltip title={tip}>{chip}</Tooltip> : chip;
}

/** Retry (or first send, once email is set up). Returns the updated report. */
export async function resendReport(report) {
  try {
    const res = await reportsApi.send(report._id);
    const updated = res.data.report;
    if (updated.email?.status === "sent") toast.success("Report emailed");
    else toast.warning(updated.email?.error || "The report couldn't be emailed");
    return updated;
  } catch (err) {
    toast.error(apiError(err, "Could not send the report"));
    return null;
  }
}

/**
 * Submitted reports: when, who, the observation, email status, and links to
 * open it or its PDF. `showSupervisee` adds the supervisee column (the
 * all-reports page). `onChanged(report)` after a resend.
 */
export default function ReportsTable({ reports, loading, showSupervisee = true, canWrite = true, onChanged, empty }) {
  const [sending, setSending] = React.useState(null);
  const columns = showSupervisee ? 5 : 4;

  const resend = async (report) => {
    setSending(report._id);
    const updated = await resendReport(report);
    setSending(null);
    if (updated) onChanged?.(updated);
  };

  return (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Submitted</TableCell>
            {showSupervisee && <TableCell>Supervisee</TableCell>}
            <TableCell>Observation</TableCell>
            <TableCell>Email</TableCell>
            <TableCell align="right">Report</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {loading && (
            <TableRow>
              <TableCell colSpan={columns} align="center" sx={{ py: 3 }}>
                Loading…
              </TableCell>
            </TableRow>
          )}
          {!loading && reports.length === 0 && (
            <TableRow>
              <TableCell colSpan={columns} align="center" sx={{ py: 3 }}>
                <Typography variant="body2" color="text.secondary">
                  {empty || "No observation reports yet."}
                </Typography>
              </TableCell>
            </TableRow>
          )}
          {reports.map((r) => (
            <TableRow key={r._id} hover>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{formatDate(r.submittedAt)}</TableCell>
              {showSupervisee && (
                <TableCell>
                  <Link component={RouterLink} to={`/portal/supervisees/${r.superviseeId}`} underline="hover">
                    {r.superviseeName}
                  </Link>
                </TableCell>
              )}
              <TableCell sx={{ whiteSpace: "nowrap" }}>
                {formatDate(r.observationDate)}
                <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>
                  {time12(r.startTime)}–{time12(r.endTime)}
                </Typography>
              </TableCell>
              <TableCell>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                  <EmailStatusChip email={r.email} />
                  {canWrite && r.email?.status !== "sent" && (
                    <Button size="small" onClick={() => resend(r)} disabled={sending === r._id}>
                      {sending === r._id ? "Sending…" : "Retry"}
                    </Button>
                  )}
                </Box>
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                <Button size="small" component={RouterLink} to={`/portal/reports/${r._id}`}>
                  Open
                </Button>
                <Button size="small" href={reportsApi.pdfUrl(r._id)} target="_blank" rel="noopener noreferrer">
                  PDF
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
