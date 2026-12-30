import "./App.css";
import { BrowserRouter as Router, Routes, Route, Navigate, useParams } from "react-router-dom";
import BannerSection from "./Pages/Home/BannerSection";
import AboutMeSection from "./Pages/Home/AboutMeSection";
import TestimonialSection from "Pages/Home/TestimonialSection/TestimonialSection";
// import "react-responsive-3d-carousel/dist/styles.css";
import Layout from "Layout/Layout";
import Blogs from "Pages/Blogs/Blogs";
import BlogPage from "Pages/BlogPage/BlogPage";
import Login from "Pages/Login/Login";
import Account from "Pages/Account/Account";
import About from "Pages/About/About";
import Resources from "Pages/Resources/Resources";
import ResourceDetail from "Pages/Resources/ResourceDetail";
import GamePlayer from "Pages/Games/library/GamePlayer";
import RequireLogin from "Pages/Games/RequireLogin";
import SuccessPayment from "Utils/SuccessPayment";
import ErrorPayment from "Utils/ErrorPayment";
import VideoPlayer from "Pages/VideoPlayer/VideoPlayer";
import Process from "Pages/Home/Process/Process";
import BlogPreview from "Pages/Home/BlogPreview";
import Contact from "Pages/Contact/Contact";
import SupervisionShowcase from "Pages/Home/SupervisionShowcase";
import OfferingsSection from "Pages/Home/OfferingsSection";
import AccountBenefits from "Pages/Home/AccountBenefits";
import GamesHome from "Pages/Games/GamesHome";
import PolicyPage from "Pages/Policies/PolicyPage";
import ScrollToTop from "Utils/ScrollToTop";
import Seo from "Utils/Seo";

// Supervision portal (supervisees + supervisor admin views).
import RequirePortalRole from "Pages/Portal/RequirePortalRole";
import SetPassword from "Pages/Portal/SetPassword";
import AcceptInvite from "Pages/Portal/AcceptInvite";
import { ForgotPassword, ResetPassword } from "Pages/Login/ForgotPassword";
import SuperviseeDashboard from "Pages/Portal/SuperviseeDashboard";
import SupervisorDashboard from "Pages/Portal/SupervisorDashboard";
import SuperviseeDetail from "Pages/Portal/SuperviseeDetail";
import BoardsAdmin from "Pages/Portal/BoardsAdmin";
import SupervisionPlans from "Pages/Portal/SupervisionPlans";
import { SharedRoster, SharedSupervisee } from "Pages/Portal/SharedWithMe";
import OrganisationsAdmin from "Pages/Admin/OrganisationsAdmin";
import Checkout from "Pages/Portal/Checkout";
import ReportsHistory from "Pages/Portal/reports/ReportsHistory";
import ObservationReportForm from "Pages/Portal/reports/ObservationReportForm";
import ObservationReportView from "Pages/Portal/reports/ObservationReportView";

// Domain-based game imports (Domain 1 moved)
import { ReceptiveFunctionGame } from "Pages/Games/Domain/1/Game1";
import { Game2 } from "Pages/Games/Domain/1/Game2";
// Levels 3-10 are paid: their code is loaded from the backend after a
// purchase check, never bundled here (PremiumGame.jsx).
import PremiumGame from "Pages/Games/Domain/1/PremiumGame";

// /games/free/<slug> -> /games/play/<slug>
function OldFreeGame() {
  const { slug } = useParams();
  return <Navigate to={`/games/play/${slug}`} replace />;
}

function App() {
  return (
    <div className="App">
      <Router>
        <ScrollToTop />
        <Layout>
          <Routes>
            <Route
              path="/"
              element={
                <>
                  <Seo />
                  <BannerSection />
                  {/* The supervision portal sits right under the hero: it's
                      the offering the business most wants people to find. */}
                  <SupervisionShowcase />
                  <OfferingsSection />
                  {/* The bundles are in the header's Resources menu now. */}
                  <AccountBenefits />
                  <AboutMeSection />
                  <TestimonialSection />
                  <Process />
                  <BlogPreview />
                  <Contact />
                  {/* <GamesHome /> */}
                </>
              }
            />
            {/* Add more routes here if needed */}
            <Route
              path="/blogs"
              element={
                <>
                  <Seo
                    title="Blog"
                    description="Articles on Applied Behavior Analysis, autism, parenting and skill-building from the ABA Virtual team."
                  />
                  <Blogs />
                </>
              }
            />
            <Route path="/blogs/:id" element={<BlogPage />} />
            <Route path="/login" element={<><Seo title="Log in" noindex /><Login /></>} />
            <Route path="/forgot-password" element={<><Seo title="Forgot password" noindex /><ForgotPassword /></>} />
            <Route path="/reset-password" element={<><Seo title="Reset password" noindex /><ResetPassword /></>} />
            <Route path="/signup" element={<><Seo title="Sign up" noindex /><Login /></>} />
            <Route path="/account" element={<><Seo title="My account" noindex /><Account /></>} />
            <Route
              path="/about"
              element={
                <>
                  <Seo
                    title="About"
                    description="Meet the team behind ABA Virtual: Applied Behavior Analysis training, resources and supervision delivered online."
                  />
                  <About />
                </>
              }
            />
            <Route
              path="/games"
              element={
                <>
                  <Seo
                    title="Learning games"
                    description="Interactive ABA learning games that build receptive language, matching and everyday skills."
                  />
                  <GamesHome />
                </>
              }
            />
            {/* Domain listing route */}
            <Route
              path="/games/domain/:domainId"
              element={
                <>
                  <Seo title="Learning games" />
                  <GamesHome />
                </>
              }
            />
            {/* Domain 1 specific game routes (canonical). Login required to play. */}
            <Route
              path="/games/domain/1/1"
              element={<RequireLogin><ReceptiveFunctionGame /></RequireLogin>}
            />
            <Route path="/games/domain/1/2" element={<RequireLogin><Game2 /></RequireLogin>} />
            <Route path="/games/domain/1/3" element={<RequireLogin><PremiumGame gameId={3} title="Find the Feature" /></RequireLogin>} />
            <Route path="/games/domain/1/4" element={<RequireLogin><PremiumGame gameId={4} title="Feature Quest" /></RequireLogin>} />
            <Route path="/games/domain/1/5" element={<RequireLogin><PremiumGame gameId={5} title="Class Match" /></RequireLogin>} />
            <Route path="/games/domain/1/6" element={<RequireLogin><PremiumGame gameId={6} /></RequireLogin>} />
            <Route path="/games/domain/1/7" element={<RequireLogin><PremiumGame gameId={7} /></RequireLogin>} />
            <Route path="/games/domain/1/8" element={<RequireLogin><PremiumGame gameId={8} /></RequireLogin>} />
            <Route path="/games/domain/1/9" element={<RequireLogin><PremiumGame gameId={9} /></RequireLogin>} />
            <Route path="/games/domain/1/10" element={<RequireLogin><PremiumGame gameId={10} /></RequireLogin>} />
            {/* Games library (games/manifest.json): login required to play;
                the API enforces it too. */}
            <Route path="/games/play/:slug" element={<GamePlayer />} />
            {/* The old Free Games category, now the Fun & Play domain. */}
            <Route path="/games/free" element={<Navigate to="/games?domain=fun-and-play" replace />} />
            <Route path="/games/free/:slug" element={<OldFreeGame />} />
            {/* Removed legacy top-level /games/:id routes to enforce /games/domain/1/:gameId pattern */}
            <Route
              path="/resources"
              element={
                <>
                  <Seo
                    title="Resources"
                    description="ABA guide books, workbooks, video trainings and bundles for parents, caretakers and behavior technicians."
                  />
                  <Resources />
                </>
              }
            />
            <Route path="/resources/:id" element={<ResourceDetail />} />
            <Route path="/resources/:id/watch" element={<><Seo title="Watch" noindex /><VideoPlayer /></>} />
            <Route
              path="/contact"
              element={
                <div className="py-14">
                  <Seo
                    title="Contact"
                    description="Get in touch with ABA Virtual about parent training, trainings, resources or the supervision portal."
                  />
                  <Contact />
                </div>
              }
            />
            {/* Supervision portal. These guards choose which screens to
                offer; the API enforces the same rules independently, so a
                hand-typed URL gets a 403, not someone else's data. */}
            <Route path="/portal/set-password" element={<><Seo title="Set password" noindex /><SetPassword /></>} />
            <Route path="/portal/invite" element={<><Seo title="Supervision invitation" noindex /><AcceptInvite /></>} />
            {/* Plan checkout: shows the new end date, then PayFast. Sends
                signed-out visitors to log in with the plan kept. */}
            <Route path="/checkout" element={<><Seo title="Checkout" noindex /><Checkout /></>} />
            {/* Internal ABA Virtual screen; /admin checks siteAdmin server-side. */}
            <Route
              path="/admin/organisations"
              element={<><Seo title="Custom plans" noindex /><OrganisationsAdmin /></>}
            />
            {/* Public: the plans page sells to visitors as well as renewing
                supervisors, and handles signed-out buyers itself. */}
            <Route
              path="/supervision-plans"
              element={
                <>
                  <Seo
                    title="Supervision portal & pricing"
                    description="The ABA Virtual supervision portal: supervisees log fieldwork hours, supervisors track meetings, progress and assignments. Monthly or yearly plans for supervisors; supervisees join free."
                  />
                  <SupervisionPlans />
                </>
              }
            />
            {/* View-only access someone shared with this account. Any signed-
                in user may open these; the API decides what, if anything,
                they can see. */}
            <Route path="/portal/shared" element={<SharedRoster />} />
            <Route path="/portal/shared/:supervisorId/:id" element={<SharedSupervisee />} />
            <Route
              path="/portal"
              element={
                <RequirePortalRole role="supervisee">
                  <SuperviseeDashboard />
                </RequirePortalRole>
              }
            />
            <Route
              path="/portal/supervisees"
              element={
                <RequirePortalRole role="supervisor">
                  <SupervisorDashboard />
                </RequirePortalRole>
              }
            />
            <Route
              path="/portal/supervisees/:id"
              element={
                <RequirePortalRole role="supervisor">
                  <SuperviseeDetail />
                </RequirePortalRole>
              }
            />
            {/* Observation Supervision Reports (supervisor only; the API checks too). */}
            <Route
              path="/portal/reports"
              element={
                <RequirePortalRole role="supervisor">
                  <Seo title="Observation reports" noindex />
                  <ReportsHistory />
                </RequirePortalRole>
              }
            />
            <Route
              path="/portal/reports/new"
              element={
                <RequirePortalRole role="supervisor">
                  <Seo title="Observation report" noindex />
                  <ObservationReportForm />
                </RequirePortalRole>
              }
            />
            <Route
              path="/portal/reports/:reportId"
              element={
                <RequirePortalRole role="supervisor">
                  <Seo title="Observation report" noindex />
                  <ObservationReportView />
                </RequirePortalRole>
              }
            />
            <Route
              path="/portal/boards"
              element={
                <RequirePortalRole role="supervisor">
                  <BoardsAdmin />
                </RequirePortalRole>
              }
            />
            <Route path="/success" element={<><Seo title="Payment successful" noindex /><SuccessPayment /></>} />
            <Route path="/error" element={<><Seo title="Payment failed" noindex /><ErrorPayment /></>} />
            <Route
              path="/privacy-policy"
              element={<PolicyPage slug="privacy-policy" />}
            />
            <Route
              path="/refund-policy"
              element={<PolicyPage slug="refund-policy" />}
            />
            <Route
              path="/terms-and-conditions"
              element={<PolicyPage slug="terms-and-conditions" />}
            />
            <Route
              path="/service-delivery-policy"
              element={<PolicyPage slug="service-delivery-policy" />}
            />
            {/* Unknown URLs: a real "not found" page (noindex) instead of an
                empty layout, so search engines don't index broken links. */}
            <Route
              path="*"
              element={
                <div className="min-h-[60vh] flex flex-col items-center justify-center text-center px-6 pt-[120px] pb-16">
                  <Seo title="Page not found" noindex />
                  <h1 className="text-[40px] font-semibold text-[#265c7e] mb-3">
                    Page not found
                  </h1>
                  <p className="text-gray-600 mb-6">
                    The page you're looking for doesn't exist or has moved.
                  </p>
                  <a
                    href="/"
                    className="bg-[#265c7e] text-white font-semibold px-6 py-3 rounded-lg no-underline"
                  >
                    Back to home
                  </a>
                </div>
              }
            />
          </Routes>
        </Layout>
      </Router>
    </div>
  );
}

export default App;
