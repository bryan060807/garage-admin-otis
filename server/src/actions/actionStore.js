class ActionStoreConflictError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ActionStoreConflictError";
    this.code = code;
  }
}

function clone(value) {
  return structuredClone(value);
}

function freezeSnapshot(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const entry of Object.values(value)) freezeSnapshot(entry);
  return value;
}

class ActionStore {
  async create() {
    throw new Error("ActionStore.create() is not implemented.");
  }

  async get() {
    throw new Error("ActionStore.get() is not implemented.");
  }

  async getByIdempotencyKey() {
    throw new Error("ActionStore.getByIdempotencyKey() is not implemented.");
  }

  async list() {
    throw new Error("ActionStore.list() is not implemented.");
  }

  async update() {
    throw new Error("ActionStore.update() is not implemented.");
  }

  describePersistence() {
    throw new Error("ActionStore.describePersistence() is not implemented.");
  }
}

class InMemoryActionStore extends ActionStore {
  #proposals = new Map();
  #idempotencyKeys = new Map();

  describePersistence() {
    return {
      kind: "in-memory",
      volatile: true,
      resetOnRestart: true,
      message: "Preview action state is volatile and resets when the control plane restarts.",
    };
  }

  async create(proposal) {
    if (this.#proposals.has(proposal.id)) {
      throw new ActionStoreConflictError("proposal_exists", "The proposal already exists.");
    }
    if (this.#idempotencyKeys.has(proposal.idempotencyKey)) {
      throw new ActionStoreConflictError("idempotency_key_exists", "The idempotency key is already in use.");
    }

    const snapshot = freezeSnapshot(clone(proposal));
    this.#proposals.set(proposal.id, snapshot);
    this.#idempotencyKeys.set(proposal.idempotencyKey, proposal.id);
    return clone(snapshot);
  }

  async get(proposalId) {
    const proposal = this.#proposals.get(proposalId);
    return proposal ? clone(proposal) : null;
  }

  async getByIdempotencyKey(idempotencyKey) {
    const proposalId = this.#idempotencyKeys.get(idempotencyKey);
    return proposalId ? this.get(proposalId) : null;
  }

  async list() {
    return Array.from(this.#proposals.values(), clone);
  }

  async update(proposalId, expectedVersion, updateProposal) {
    const current = this.#proposals.get(proposalId);
    if (!current) return null;
    if (current.version !== expectedVersion) {
      throw new ActionStoreConflictError("stale_version", "The proposal version has changed.");
    }

    const updated = updateProposal(clone(current));
    if (!updated || updated.id !== current.id || updated.idempotencyKey !== current.idempotencyKey) {
      throw new Error("Action store update attempted to change immutable proposal identity.");
    }

    const snapshot = freezeSnapshot(clone(updated));
    this.#proposals.set(proposalId, snapshot);
    return clone(snapshot);
  }
}

module.exports = {
  ActionStore,
  ActionStoreConflictError,
  InMemoryActionStore,
};
