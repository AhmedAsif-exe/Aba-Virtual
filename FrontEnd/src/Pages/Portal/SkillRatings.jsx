import * as React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/DeleteOutline";

// Mirrors DEFAULT_SKILLS in BackEnd/Schema/SupervisionAssignment.js; the
// server refuses a "default" skill not on this list.
export const DEFAULT_SKILLS = [
  "Presentation of the concept",
  "Answered Supervisor's questions",
  "Engagement",
  "Understanding of the concept",
];
const SCORES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const NAME_MAX = 100;
const DETAILS_MAX = 2000;
let nextKey = 0;
const newKey = () => `skill-${++nextKey}`;

/** The editor's rows from an assignment: the four defaults, then its custom skills. */
export function skillRowsFrom(saved = []) {
  const byName = new Map(saved.map((s) => [s.name, s]));
  const defaults = DEFAULT_SKILLS.map((name) => ({
    key: newKey(),
    name,
    type: "default",
    rating: byName.get(name)?.rating ?? null,
    details: byName.get(name)?.details || "",
  }));
  const custom = saved
    .filter((s) => s.type === "custom")
    .map((s) => ({ key: newKey(), name: s.name, type: "custom", rating: s.rating ?? null, details: s.details || "" }));
  return [...defaults, ...custom];
}

/** What the server takes (it drops skills with neither a score nor details). */
export const skillRowsToBody = (rows) =>
  rows.map(({ name, type, rating, details }) => ({ name, type, rating, details }));

/** Average of the scored skills, to one decimal, as the server works it out. */
export function averageOf(rows) {
  const scores = rows.map((r) => r.rating).filter((r) => r != null);
  if (!scores.length) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
}

/**
 * Skill-based ratings for an assignment or presentation. Every skill has its
 * own 1-10 scale (click a number; click it again to clear) and its own
 * details. "Add Skill" adds a custom skill; custom skills can be removed
 * before saving. Controlled: `rows` and `onChange(rows)`.
 */
export default function SkillRatings({ rows, onChange }) {
  const [adding, setAdding] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [nameError, setNameError] = React.useState("");
  const addInput = React.useRef(null);

  const update = (key, patch) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const remove = (row) => {
    const hasContent = row.rating != null || row.details.trim();
    if (hasContent && !window.confirm(`Remove "${row.name}" and its rating?`)) return;
    onChange(rows.filter((r) => r.key !== row.key));
  };

  const add = () => {
    const name = newName.trim().replace(/\s+/g, " ");
    if (!name) return setNameError("Enter a name for the skill");
    if (name.length > NAME_MAX) return setNameError(`Up to ${NAME_MAX} characters`);
    if (rows.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
      return setNameError("That skill is already on the list");
    }
    onChange([...rows, { key: newKey(), name, type: "custom", rating: null, details: "" }]);
    setNewName("");
    setNameError("");
    setAdding(false);
  };

  React.useEffect(() => {
    if (adding) addInput.current?.focus();
  }, [adding]);

  const average = averageOf(rows);

  return (
    <Box>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 1, mb: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          Skill ratings
        </Typography>
        <Typography variant="caption" color="text.secondary" aria-live="polite">
          {average == null ? "Optional · visible to the supervisee" : `Overall ${average} / 10 · visible to the supervisee`}
        </Typography>
      </Box>

      <Stack spacing={1.5}>
        {rows.map((row) => (
          <SkillRow key={row.key} row={row} onChange={(patch) => update(row.key, patch)} onRemove={() => remove(row)} />
        ))}
      </Stack>

      {adding ? (
        <Box
          sx={{ mt: 1.5, display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: 1, alignItems: { sm: "flex-start" } }}
        >
          <TextField
            inputRef={addInput}
            size="small"
            label="Custom skill name"
            value={newName}
            onChange={(e) => {
              setNewName(e.target.value);
              setNameError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault(); // don't submit the assignment form
                add();
              }
              if (e.key === "Escape") setAdding(false);
            }}
            error={Boolean(nameError)}
            helperText={nameError || " "}
            inputProps={{ maxLength: NAME_MAX }}
            sx={{ flex: 1 }}
          />
          <Stack direction="row" spacing={1}>
            <Button variant="contained" onClick={add} sx={{ minHeight: 40 }}>
              Add
            </Button>
            <Button
              onClick={() => {
                setAdding(false);
                setNewName("");
                setNameError("");
              }}
              sx={{ minHeight: 40 }}
            >
              Cancel
            </Button>
          </Stack>
        </Box>
      ) : (
        <Button startIcon={<AddIcon />} variant="outlined" onClick={() => setAdding(true)} sx={{ mt: 1.5 }}>
          Add Skill
        </Button>
      )}
    </Box>
  );
}

function SkillRow({ row, onChange, onRemove }) {
  const labelId = `${row.key}-label`;
  return (
    <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1.5, p: { xs: 1.25, sm: 1.5 } }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
        <Typography id={labelId} variant="body2" sx={{ fontWeight: 600, flex: 1, minWidth: 0, wordBreak: "break-word" }}>
          {row.name}
          {row.type === "custom" && (
            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
              Custom
            </Typography>
          )}
        </Typography>
        {row.type === "custom" && (
          <IconButton size="small" title={`Remove ${row.name}`} aria-label={`Remove ${row.name}`} onClick={onRemove}>
            <DeleteIcon fontSize="small" />
          </IconButton>
        )}
      </Box>

      {/* One button per score: picked by clicking, never typed. Clicking the
          chosen score again clears it. */}
      <ToggleButtonGroup
        exclusive
        value={row.rating}
        onChange={(_, value) => onChange({ rating: value ?? null })}
        aria-labelledby={labelId}
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "repeat(5, 1fr)", sm: "repeat(10, 1fr)" },
          gap: 0.75,
          "& .MuiToggleButtonGroup-grouped": {
            m: 0,
            border: 1,
            borderColor: "divider",
            borderRadius: "8px !important",
          },
        }}
      >
        {SCORES.map((n) => (
          <ToggleButton
            key={n}
            value={n}
            aria-label={`${n} out of 10`}
            sx={{
              minHeight: 40,
              py: 0.5,
              fontWeight: 700,
              fontSize: 15,
              color: "text.primary",
              "&.Mui-selected, &.Mui-selected:hover": {
                bgcolor: "primary.main",
                color: "primary.contrastText",
                borderColor: "primary.main",
              },
            }}
          >
            {n}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      <TextField
        label="Details"
        placeholder="Add comments or explanation…"
        value={row.details}
        onChange={(e) => onChange({ details: e.target.value })}
        multiline
        minRows={2}
        fullWidth
        size="small"
        inputProps={{ maxLength: DETAILS_MAX, "aria-label": `Details for ${row.name}` }}
        sx={{ mt: 1.25 }}
      />
    </Box>
  );
}
