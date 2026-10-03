import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccountSelect } from "@/components/account-select";

const OPTIONS = [
  { id: "claude", label: "Claude · no account", providerLabel: "Claude", accountLabel: "no account" },
  { id: "deepseek", label: "DeepSeek", providerLabel: "DeepSeek", accountLabel: null },
  { id: "claude~3fa94c0b12de", label: "Claude · Work", providerLabel: "Claude", accountLabel: "Work" },
];

describe("AccountSelect", () => {
  it("groups a provider's accounts under it, and lists any other provider plainly", () => {
    const onChange = vi.fn();
    render(<AccountSelect id="picker" value="claude" options={OPTIONS} onChange={onChange} />);
    const select = screen.getByRole("combobox");
    const groups = select.querySelectorAll("optgroup");
    expect([...groups].map((group) => group.label)).toEqual(["Claude"]);
    expect([...groups[0]!.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "no account",
      "Work",
    ]);
    expect(screen.getByRole("option", { name: "DeepSeek" }).parentElement).toBe(select);

    fireEvent.change(select, { target: { value: "claude~3fa94c0b12de" } });
    expect(onChange).toHaveBeenCalledWith("claude~3fa94c0b12de");
  });
});
