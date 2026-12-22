import { describe, expect, it } from "vitest";
import { deriveCompany, normalizeDomain } from "./company.js";

describe("normalizeDomain", () => {
  it.each([
    ["hmi-project.com", "hmi-project.com"],
    ["  HMI-Project.COM  ", "hmi-project.com"],
    ["https://www.hmi-project.com/de/kontakt?x=1#top", "hmi-project.com"],
    ["hmi-project.com:8080", "hmi-project.com"],
    ["hmi-project.com.", "hmi-project.com"],
    ["mueller.co.uk", "mueller.co.uk"],
    ["müller.de", "xn--mller-kva.de"],
  ])("%j -> %j", (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "hmi-project",
    "HMI Project",
    "-bad.com",
    "bad-.com",
    "a..com",
    "192.168.0.1",
    "x_y.com",
    `${"a".repeat(64)}.com`,
  ])("rejects %j", (input) => {
    expect(() => normalizeDomain(input)).toThrow();
  });
});

describe("deriveCompany", () => {
  it("derives everything from the domain", () => {
    expect(deriveCompany({ companyDomain: "hmi-project.com" })).toEqual({
      companyDomain: "hmi-project.com",
      displayName: "",
      companyName: "hmi-project.com",
      companySlug: "hmi-project",
      namespace: "com.hmi-project.custom-icons",
      version: "1.0.0",
    });
  });

  it("uses the display name only for what HELIO shows", () => {
    expect(deriveCompany({ companyDomain: "hmi-project.com", displayName: "  HMI Project " })).toMatchObject({
      displayName: "HMI Project",
      companyName: "HMI Project",
      companySlug: "hmi-project",
      namespace: "com.hmi-project.custom-icons",
    });
  });

  it("handles multi-part endings and internationalized domains", () => {
    expect(deriveCompany({ companyDomain: "mueller.co.uk" })).toMatchObject({
      companySlug: "mueller-co",
      namespace: "uk.co.mueller.custom-icons",
    });
    expect(deriveCompany({ companyDomain: "müller.de" })).toMatchObject({
      companyName: "müller.de",
      companySlug: "xn--mller-kva",
      namespace: "de.xn--mller-kva.custom-icons",
    });
  });

  it("accepts versions like 1.2.0", () => {
    expect(deriveCompany({ companyDomain: "a.com", version: " 1.12.0 " }).version).toBe("1.12.0");
  });

  it.each(["1", "1.0", "v1.0.0", "1.0.0-beta", "01.0.0", "1.0.0.0"])("rejects the version %j", (version) => {
    expect(() => deriveCompany({ companyDomain: "a.com", version })).toThrow(/not a valid version/);
  });

  it("rejects a display name that is too long", () => {
    expect(() => deriveCompany({ companyDomain: "a.com", displayName: "x".repeat(101) })).toThrow(/display name/);
  });
});
