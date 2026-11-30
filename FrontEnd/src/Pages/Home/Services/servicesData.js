// The services shown in the homepage carousel (ServicesCarousel.jsx).
//
// Client-approved wording: change it here, word for word, and nowhere else.
// Add, remove or reorder entries freely; the carousel counts the slides
// from this list. Services can have different numbers of points; the card
// keeps the height of the longest one. `id` only has to be unique.

export const SERVICES = [
  {
    id: "assessment",
    title: "Behavioral & Curriculum Assessment",
    points: [
      "Skills assessments",
      "Parent interviews and direct observation via telehealth",
      "Strengths, gaps, and priority goal identification",
      "Clear written summary with recommendations",
    ],
  },
  {
    id: "parent-coaching",
    title: "Parent Coaching Programs",
    points: [
      "Practical strategies for everyday routines",
      "Live coaching during real-time activities",
      "Positive reinforcement and behavior management training",
      "Communication and daily living skill support",
      "Ongoing check-ins to build parent confidence",
    ],
  },
  {
    id: "school-readiness",
    title: "School Readiness Programs",
    points: [
      "Attention, sitting, and group-participation skills",
      "Following instructions and classroom routines",
      "Social and peer-interaction skills",
      "Self-help and independence (toileting, eating, transitions)",
      "Early academic and communication foundations",
    ],
  },
  {
    id: "supervision",
    // Wording from the client's final document. Their first message said
    // "Supervision for Clinical, Home-Based & School-Based ABAT/IBT";
    // waiting for them to confirm which one to keep.
    title: "Supervision for Home-Based & School-Based ABAT/IBT",
    points: [
      "Regular remote supervision sessions",
      "Live session observation and performance feedback",
      "Treatment plan and program implementation guidance",
      "Data collection and documentation training",
      "Professional growth and skill development support",
    ],
  },
  {
    id: "iep",
    title: "IEP Development & Progress Tracking",
    points: [
      "Measurable, individualized IEP goals",
      "Alignment of goals with assessment results",
      "Ongoing data collection and progress monitoring",
      "Regular progress reports and goal updates",
      "Support for school meetings and team collaboration",
    ],
  },
  {
    id: "telehealth-cohorts",
    title: "Telehealth Cohorts",
    points: [
      "Small-group cohorts for ABA professionals and supervisees, led live online",
      "Hands-on training in assessments, IEP/BIP writing, and data sheets",
      "Remote supervision skills: reviewing recorded sessions and giving corrective feedback",
      "Practical templates and resources to use right away in your own practice",
      "Weekly goal reviews with personal feedback throughout the program",
    ],
  },
];
