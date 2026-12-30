import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import ContactsHiddenNote from "../ContactsHiddenNote";
import { CONTACT_HIDDEN_NOTICE, CONTACT_HIDDEN_STAFF_MARK } from "@/shared/lib/contact-mask";

afterEach(cleanup);

describe("ContactsHiddenNote", () => {
  it("shows nothing for a normal message", () => {
    const { container } = render(<ContactsHiddenNote message={{ content: "hello" }} own />);
    expect(container.textContent).toBe("");
  });

  it("shows the sender the safety notice on their own hidden message", () => {
    render(<ContactsHiddenNote message={{ content: "call [hidden]", contactsHidden: true }} own />);
    expect(screen.getByText(CONTACT_HIDDEN_NOTICE)).toBeTruthy();
  });

  it("shows nothing to the other party (they only see [hidden] in the text)", () => {
    const { container } = render(<ContactsHiddenNote message={{ content: "call [hidden]", contactsHidden: true }} own={false} />);
    expect(container.textContent).toBe("");
  });

  it("shows staff the 'hidden from client and expert' mark on the original text", () => {
    render(<ContactsHiddenNote message={{ content: "call 98765 43210", contactsHidden: true, showsOriginal: true }} />);
    expect(screen.getByText(CONTACT_HIDDEN_STAFF_MARK)).toBeTruthy();
    expect(screen.queryByText(CONTACT_HIDDEN_NOTICE)).toBeNull();
  });
});
