import { Component } from "react";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

// Keeps the rest of AI PM Control usable when one tab fails to render.
export default class TabErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`[AI PM Control] ${this.props.name || "A tab"} failed to render:`, error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex flex-col items-center gap-3 rounded-3xl border border-destructive/40 bg-destructive/5 p-8 text-center" role="alert">
        <CircleAlert className="h-6 w-6 text-destructive" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-semibold">{this.props.name || "This tab"} could not be shown</p>
          <p className="text-sm text-muted-foreground">{String(this.state.error?.message || this.state.error)}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </div>
    );
  }
}
