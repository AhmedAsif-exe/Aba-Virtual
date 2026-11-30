import * as React from "react";
import { useNavigate } from "react-router-dom";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AddIcon from "@mui/icons-material/Add";
import { toast } from "react-toastify";

import { PageHeading, PortalContainer } from "../PortalShared";
import { SupervisorPlanBanner, usePlan } from "../PlanNotices";
import { apiError, reportsApi, supervisorApi } from "../portalApi";
import ReportsTable from "./ReportsTable";

/** /portal/reports: every Observation Supervision Report this supervisor has filed. */
export default function ReportsHistory() {
  const navigate = useNavigate();
  const { canWrite } = usePlan();
  const [reports, setReports] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [supervisees, setSupervisees] = React.useState([]);
  const [filter, setFilter] = React.useState("");

  React.useEffect(() => {
    supervisorApi
      .listSupervisees()
      .then((res) => setSupervisees(res.data.supervisees || []))
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    reportsApi
      .list(filter || undefined)
      .then((res) => active && setReports(res.data.reports || []))
      .catch((err) => toast.error(apiError(err, "Could not load reports")))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [filter]);

  const replace = (updated) => setReports((list) => list.map((r) => (r._id === updated._id ? { ...r, ...updated } : r)));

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
        title="Observation reports"
        subtitle="Observation Supervision Reports you've submitted, with their PDFs and email status."
        action={
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => navigate(filter ? `/portal/reports/new?supervisee=${filter}` : "/portal/reports/new")}
            disabled={!canWrite}
          >
            New report
          </Button>
        }
      />
      <SupervisorPlanBanner />
      <Card variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
        <TextField
          select
          size="small"
          label="Supervisee"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          sx={{ minWidth: 240, mb: 2 }}
        >
          <MenuItem value="">All supervisees</MenuItem>
          {supervisees.map((p) => (
            <MenuItem key={p._id} value={p._id}>
              {p.name}
            </MenuItem>
          ))}
        </TextField>
        <ReportsTable reports={reports} loading={loading} canWrite={canWrite} onChanged={replace} />
      </Card>
    </PortalContainer>
  );
}
