const config = require("../config");
const { createActionService } = require("../actions/actionService");

function actionResponse(result, status = 200) {
  return {
    status,
    body: result,
  };
}

function createActionHandlers(dependencies = {}) {
  const service = dependencies.actionService || createActionService({
    proposalTtlMs: dependencies.proposalTtlMs || config.actionProposalTtlMs,
    operatorId: dependencies.operatorId || config.garageOperatorId,
    operatorDisplayName: dependencies.operatorDisplayName || config.garageOperatorDisplayName,
  });

  return {
    async createProposal(body) {
      const result = await service.createProposal(body);
      return actionResponse(result, result.replayed ? 200 : 201);
    },

    async listProposals(filters) {
      return actionResponse(await service.listProposals(filters));
    },

    async getProposal(proposalId) {
      return actionResponse(await service.getProposal(proposalId));
    },

    async approveProposal(proposalId, body) {
      return actionResponse(await service.approveProposal(proposalId, body));
    },

    async rejectProposal(proposalId, body) {
      return actionResponse(await service.rejectProposal(proposalId, body));
    },
  };
}

const handlers = createActionHandlers();

module.exports = {
  approveProposal: handlers.approveProposal,
  createActionHandlers,
  createProposal: handlers.createProposal,
  getProposal: handlers.getProposal,
  listProposals: handlers.listProposals,
  rejectProposal: handlers.rejectProposal,
};
