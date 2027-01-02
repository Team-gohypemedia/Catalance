// Opens a public page only while its switch in Admin → Website content → Pages on or off is on
// (round 8, W1): the Marketplace page (off for launch → /services) and Campus (on → as today; off → home).
// Waits for the switches before deciding, so a page that is on never bounces away while they load.
import PropTypes from "prop-types";
import { Navigate } from "react-router-dom";
import Loader from "@/components/common/Loader";
import { useSiteInfo } from "@/shared/hooks/use-site-info";

const SiteSwitchGate = ({ name, redirectTo, children }) => {
  const { info, loaded } = useSiteInfo();
  if (!loaded) return <Loader />;
  if (!info[name]) return <Navigate replace to={redirectTo} />;
  return children;
};

SiteSwitchGate.propTypes = {
  name: PropTypes.oneOf(["marketplacePublic", "campusPublic"]).isRequired,
  redirectTo: PropTypes.string.isRequired,
  children: PropTypes.node.isRequired,
};

export default SiteSwitchGate;
