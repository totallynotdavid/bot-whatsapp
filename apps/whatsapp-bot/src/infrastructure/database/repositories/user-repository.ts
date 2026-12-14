import type { DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import type { UserStore } from "../../../application/ports/user-store";
import type { User } from "../../../domain/user";
import { Rank } from "../../../domain/user";

interface UserRow {
  phone_number: string;
  premium_expiry: string;
  customer_name: string;
}

export class UserRepository implements UserStore {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS paid_users (
        phone_number TEXT PRIMARY KEY,
        premium_expiry TEXT NOT NULL,
        customer_name TEXT NOT NULL
      );
    `);
  }

  async findByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const row = this.db
      .prepare(
        "SELECT phone_number, premium_expiry, customer_name FROM paid_users WHERE phone_number = ?"
      )
      .get(phoneNumber) as UserRow | undefined;

    if (!row || !row.premium_expiry) {
      return null;
    }

    const expiresAt = new Date(row.premium_expiry);
    const isActive = expiresAt > new Date();

    return {
      phoneNumber: row.phone_number,
      name: row.customer_name || "Usuario",
      rank: isActive ? Rank.PREMIUM : Rank.REGULAR,
      premiumExpiresAt: isActive ? expiresAt : undefined,
    };
  }

  async findAllActivePremiumUsers(): Promise<User[]> {
    const rows = this.db
      .prepare(
        "SELECT phone_number, premium_expiry, customer_name FROM paid_users"
      )
      .all() as unknown as UserRow[];

    const now = new Date();

    return rows
      .filter((row) => row.premium_expiry && new Date(row.premium_expiry) > now)
      .map((row) => ({
        phoneNumber: row.phone_number,
        name: row.customer_name || "Usuario",
        rank: Rank.PREMIUM,
        premiumExpiresAt: new Date(row.premium_expiry),
      }));
  }

  async upsertPremiumUser(user: User): Promise<void> {
    if (user.rank < Rank.PREMIUM || !user.premiumExpiresAt) {
      throw new Error("User must be premium with expiry date");
    }

    this.db
      .prepare(
        `INSERT INTO paid_users (phone_number, premium_expiry, customer_name)
         VALUES (?, ?, ?)
         ON CONFLICT(phone_number) DO UPDATE SET
           premium_expiry = excluded.premium_expiry,
           customer_name = excluded.customer_name`
      )
      .run(user.phoneNumber, user.premiumExpiresAt.toISOString(), user.name);
  }
}
