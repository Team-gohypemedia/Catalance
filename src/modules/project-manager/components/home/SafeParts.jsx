// Parts other agents built for Home: the WhatsApp prompt (agent E, components/alerts/PmWhatsAppPrompt.jsx)
// and the two-line chat summary (agent F, components/chat/ChatSummary.jsx). Each sits in a quiet error
// boundary, so a part that fails while drawing hides itself instead of breaking Home.
import { Component } from "react";
import PropTypes from "prop-types";
import { PmWhatsAppPrompt } from "@/modules/project-manager/components/alerts/PmWhatsAppPrompt";
import { ChatSummary } from "@/modules/project-manager/components/chat/ChatSummary";

class QuietBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("[PM Home] A part failed to draw:", error?.message || error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

QuietBoundary.propTypes = { children: PropTypes.node };

export const SafePmWhatsAppPrompt = () => (
  <QuietBoundary>
    <PmWhatsAppPrompt />
  </QuietBoundary>
);

export const SafeChatSummary = ({ projectId }) =>
  projectId ? (
    <QuietBoundary key={projectId}>
      <ChatSummary projectId={projectId} className="rounded-2xl border px-4 sm:px-4" />
    </QuietBoundary>
  ) : null;

SafeChatSummary.propTypes = { projectId: PropTypes.string };
