// Undo / redo: keeps snapshots of the workflow after each change.
const LIMIT = 100;

export class History {
  constructor(initial) {
    this.stack = [JSON.stringify(initial)];
    this.index = 0;
  }

  push(state) {
    const snapshot = JSON.stringify(state);
    if (snapshot === this.stack[this.index]) return; // nothing actually changed
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(snapshot);
    if (this.stack.length > LIMIT) this.stack.shift();
    this.index = this.stack.length - 1;
  }

  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index < this.stack.length - 1; }

  undo() {
    if (!this.canUndo) return null;
    this.index -= 1;
    return JSON.parse(this.stack[this.index]);
  }

  redo() {
    if (!this.canRedo) return null;
    this.index += 1;
    return JSON.parse(this.stack[this.index]);
  }
}
