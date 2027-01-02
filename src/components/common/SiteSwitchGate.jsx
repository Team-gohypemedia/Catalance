// Opens a public page only while its switch in Admin → Website content → Pages on or off is on
// (round 8, W1): the Marketplace page (off for launch → /services) and Campus (on → as today; off → home).
// Waits for the switches before deciding, so a page that is on never bounces away while they load.
// round 9 (2 Jan): adminsPass: a signed-in admin still opens the page while it is off (Campus, so the team can fix it).
import PropTypes from "prop-types";
import { Navigate } from "react-router-dom";
import Loader from "@/components/common/Loader";
import { useAuth } from "@/shared/context/AuthContext";
import { useSiteInfo } from "@/shared/hooks/use-site-info";
import { isSiteAdmin } from "@/shared/lib/site-info";

const SiteSwitchGate = ({ name, redirectTo, adminsPass = false, children }) => {
  const { info, loaded } = useSiteInfo();
  const { user, isLoading } = useAuth();
  if (!loaded) return <Loader />;
  if (info[name]) return children;
  if (adminsPass && isLoading) return <Loader />; // the session decides, so an admin never bounces while it loads
  if (adminsPass && isSiteAdmin(user)) return children;
  return <Navigate replace to={redirectTo} />;
};

SiteSwitchGate.propTypes = {
  name: PropTypes.oneOf(["marketplacePublic", "campusPublic"]).isRequired,
  redirectTo: PropTypes.string.isRequired,
  adminsPass: PropTypes.bool,
  children: PropTypes.node.isRequired,
};

export default SiteSwitchGate;
