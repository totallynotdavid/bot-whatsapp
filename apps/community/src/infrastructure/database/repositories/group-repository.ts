import type { DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import {
  GroupAlreadyRegisteredError,
  type GroupStore,
} from "../../../application/ports/group-store";
import type { Group } from "../../../domain/group";

interface GroupRow {
  group_id: string;
  group_name: string;
  contact_number: string;
  is_active: number;
}

export class GroupRepository implements GroupStore {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS premium_groups (
        group_id TEXT PRIMARY KEY,
        group_name TEXT NOT NULL,
        contact_number TEXT NOT NULL,
        is_active INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_premium_groups_contact
        ON premium_groups (contact_number);
    `);
  }

  async findByGroupId(groupId: string): Promise<Group | null> {
    const row = this.db
      .prepare(
        "SELECT group_id, group_name, contact_number, is_active FROM premium_groups WHERE group_id = ?"
      )
      .get(groupId) as GroupRow | undefined;

    return row ? this.toGroup(row) : null;
  }

  async findByContactNumber(contactNumber: string): Promise<Group[]> {
    const rows = this.db
      .prepare(
        "SELECT group_id, group_name, contact_number, is_active FROM premium_groups WHERE contact_number = ?"
      )
      .all(contactNumber) as unknown as GroupRow[];

    return rows.map((row) => this.toGroup(row));
  }

  // Reactivates only when a different owner reclaims a lapsed group.
  async registerOrReactivate(
    groupId: string,
    groupName: string,
    contactNumber: string
  ): Promise<void> {
    const existing = await this.findByGroupId(groupId);

    const isReactivationByNewOwner =
      existing !== null &&
      existing.contactNumber !== contactNumber &&
      !existing.isActive;

    if (existing && !isReactivationByNewOwner) {
      throw new GroupAlreadyRegisteredError(groupId);
    }

    this.db
      .prepare(
        `INSERT INTO premium_groups (group_id, group_name, contact_number, is_active)
         VALUES (?, ?, ?, 1)
         ON CONFLICT(group_id) DO UPDATE SET
           group_name = excluded.group_name,
           contact_number = excluded.contact_number,
           is_active = 1`
      )
      .run(groupId, groupName, contactNumber);
  }

  async setActive(groupId: string, isActive: boolean): Promise<void> {
    this.db
      .prepare("UPDATE premium_groups SET is_active = ? WHERE group_id = ?")
      .run(isActive ? 1 : 0, groupId);
  }

  private toGroup(row: GroupRow): Group {
    return {
      groupId: row.group_id,
      groupName: row.group_name,
      contactNumber: row.contact_number,
      isActive: row.is_active === 1,
    };
  }
}
