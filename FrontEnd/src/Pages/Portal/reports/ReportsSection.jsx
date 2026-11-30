import * as React from "react";
import { useNavigate } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import { toast } from "react-toastify";

import { apiError, reportsApi } from "../portalApi";
import ReportsTable from "./ReportsTable";

/** On a supervisee's page: their Observation Supervision Reports, and "New report". */
export default function ReportsSection({ superviseeId, firstName, canWrite }) {
  const navigate = useNavigate();
  const [reports, setReports] = React.useState([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    reportsApi
      .list(superviseeId)
      .then((res) => setReports(res.data.reports || []))
      .catch((err) => toast.error(apiError(err, "Could not load observation reports")))
      .finally(() => setLoading(false));
  }, [superviseeId]);

  const replace = (updated) => setReports((list) => list.map((r) => (r._id === updated._id ? { ...r, ...updated } : r)));

  return (
    <Card variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center", justifyContent: "space-between", mb: 2 }}>
        <Box>
          <Typography variant="h6">Observation reports</Typography>
          <Typography variant="body2" color="text.secondary">
            Observation Supervision Reports for {firstName}. Only you can see them here.
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => navigate(`/portal/reports/new?supervisee=${superviseeId}`)}
          disabled={!canWrite}
        >
          New report
        </Button>
      </Box>
      <ReportsTable
        reports={reports}
        loading={loading}
        showSupervisee={false}
        canWrite={canWrite}
        onChanged={replace}
        empty={`No observation reports for ${firstName} yet.`}
      />
    </Card>
  );
}
