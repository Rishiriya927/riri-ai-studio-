export type LeadStage = "new" | "qualified" | "proposal" | "negotiation" | "won" | "lost";
export interface LeadRecord {
  id: string; name: string; source: string; stage: LeadStage; consentToContact: boolean;
  optedOut: boolean; nextFollowUpAt?: string; createdAt: string; updatedAt: string;
}
export interface ProposalDraft {
  id: string; clientId: string; title: string; scope: string; deliverables: string[];
  currency: string; amountMinor: number; status: "draft" | "pending_approval" | "approved" | "rejected";
}
const stages: LeadStage[] = ["new", "qualified", "proposal", "negotiation", "won", "lost"];
export function validateLead(lead: LeadRecord): void {
  if (![lead.id, lead.name, lead.source].every(v => v.trim())) throw new Error("Lead id, name and source are required");
  if (!stages.includes(lead.stage)) throw new Error("Invalid lead stage");
  if (lead.nextFollowUpAt && !Number.isFinite(Date.parse(lead.nextFollowUpAt))) throw new Error("Invalid follow-up timestamp");
  if (lead.optedOut && lead.consentToContact) throw new Error("Opted-out leads cannot remain contactable");
}
export function canDraftOutreach(lead: LeadRecord): boolean {
  validateLead(lead);
  return lead.consentToContact && !lead.optedOut;
}
export function validateProposal(proposal: ProposalDraft): void {
  if (![proposal.id, proposal.clientId, proposal.title, proposal.scope].every(v => v.trim())) throw new Error("Proposal identity, title and scope are required");
  if (!proposal.deliverables.length || proposal.deliverables.some(v => !v.trim())) throw new Error("At least one deliverable is required");
  if (!/^[A-Z]{3}$/.test(proposal.currency)) throw new Error("Currency must be ISO-style uppercase code");
  if (!Number.isSafeInteger(proposal.amountMinor) || proposal.amountMinor < 0) throw new Error("Proposal amount must be non-negative integer minor units");
  if (proposal.status !== "draft" && proposal.status !== "pending_approval" && proposal.status !== "approved" && proposal.status !== "rejected") throw new Error("Invalid proposal status");
}
export function requestProposalApproval(proposal: ProposalDraft): ProposalDraft {
  validateProposal(proposal);
  if (proposal.status !== "draft") throw new Error("Only draft proposals can be submitted for approval");
  return { ...proposal, status: "pending_approval" };
}
