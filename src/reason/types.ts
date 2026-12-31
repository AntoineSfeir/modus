/**
 * Entity types, worked out from how entities are used. Each relation may
 * declare what it connects ("signed_to: artist or person → label"); an entity
 * is whatever type is consistent with every fact it appears in. Nothing here
 * can prove or disprove an answer. Types only narrow what gets *suggested*:
 * candidate rules, and the missing premises abduction reports.
 *
 * Unknown is always allowed: an undeclared relation or an entity with no
 * typed facts fits anywhere.
 */

import type { Store } from "../db.js";
import type { Atom, Fact, RelationSignature, Rule } from "../types.js";

/** The types an entity or variable could still be; null = no information. */
type Possible = Set<string> | null;

function narrow(current: Possible, allowed: string[]): Possible {
  if (allowed.length === 0) return current;
  if (current === null) return new Set(allowed);
  return new Set(allowed.filter((t) => current.has(t)));
}

export interface TypeClash {
  entity: string;
  /** One fact per incompatible use of the entity. */
  facts: Fact[];
}

export class TypeSystem {
  private signatures: Map<string, RelationSignature>;
  private entities = new Map<string, Possible>();
  /** Entities whose facts disagree about what they are. */
  readonly clashes: TypeClash[] = [];

  constructor(signatures: RelationSignature[], facts: Fact[]) {
    this.signatures = new Map(signatures.map((s) => [s.name, s]));
    if (signatures.length === 0) return;

    const uses = new Map<string, { fact: Fact; allowed: string[] }[]>();
    for (const fact of facts) {
      const sig = this.signatures.get(fact.relation);
      if (!sig) continue;
      for (const [name, allowed] of [[fact.subject, sig.subject], [fact.object, sig.object]] as const) {
        if (allowed.length === 0) continue;
        const list = uses.get(name) ?? [];
        list.push({ fact, allowed });
        uses.set(name, list);
      }
    }
    for (const [entity, list] of uses) {
      let possible: Possible = null;
      for (const use of list) {
        const next = narrow(possible, use.allowed);
        if (next !== null && next.size === 0) {
          this.clashes.push({ entity, facts: [list[0]!.fact, use.fact] });
          possible = null; // contradictory evidence is no evidence
          break;
        }
        possible = next;
      }
      this.entities.set(entity, possible);
    }
  }

  static of(store: Store): TypeSystem {
    const signatures = store.relationTypes();
    return new TypeSystem(signatures, signatures.length > 0 ? store.allFacts() : []);
  }

  /** Could this atom be true, going by types alone? */
  atomFits(atom: Atom): boolean {
    return this.fits([atom]);
  }

  /** Can every variable in the rule have some type that suits all its uses? */
  ruleFits(rule: Pick<Rule, "head" | "body">): boolean {
    return this.fits([rule.head, ...rule.body]);
  }

  private fits(atoms: Atom[]): boolean {
    const terms = new Map<string, Possible>();
    for (const atom of atoms) {
      const sig = this.signatures.get(atom.relation);
      if (!sig) continue;
      for (const [term, allowed] of [[atom.subject, sig.subject], [atom.object, sig.object]] as const) {
        const before = terms.has(term) ? terms.get(term)! : (this.entities.get(term) ?? null);
        const after = narrow(before, allowed);
        if (after !== null && after.size === 0) return false;
        terms.set(term, after);
      }
    }
    return true;
  }
}
