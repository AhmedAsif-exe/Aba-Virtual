import { useLocation } from "react-router-dom";
import Header from "./Header";
import Footer from "./Footer";
import { ToastContainer } from "react-toastify";
import { ContextProvider } from "Utils/Context";
import { ApolloProvider } from "@apollo/client";
import { sanityGraphQLClient } from "sanityclient";
import CartDrawer from "Pages/Resources/CartDrawer";

// Pages that fill the whole screen themselves: the game player
// (/games/play/:slug) has its own slim bar instead of the site header.
const isFullScreenPage = (pathname) => pathname.startsWith("/games/play/");

const Layout = (props) => {
  const { pathname } = useLocation();
  const bare = isFullScreenPage(pathname);
  return (
    <>
      <ApolloProvider client={sanityGraphQLClient}>
        <ContextProvider>
          {!bare && <Header />}
          <ToastContainer position="top-right" />
          {props.children}
          <CartDrawer />
          {!bare && <Footer />}
        </ContextProvider>
      </ApolloProvider>
    </>
  );
};

export default Layout;
