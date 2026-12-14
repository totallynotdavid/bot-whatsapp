import type { User } from "../../domain/user";
import {
  Rank,
  createOwnerUser,
  createRegularUser,
  calculatePremiumExpiryDate,
} from "../../domain/user";
import type { UserStore } from "../ports/user-store";

export class UserService {
  constructor(
    private readonly users: UserStore,
    private readonly ownerPhone: string
  ) {}

  async getUser(phoneNumber: string): Promise<User> {
    if (phoneNumber === this.ownerPhone) {
      return createOwnerUser(this.ownerPhone);
    }

    const userFromDb = await this.users.findByPhoneNumber(phoneNumber);
    return userFromDb || createRegularUser(phoneNumber);
  }

  async grantPremium(
    phoneNumber: string,
    days: number,
    name?: string
  ): Promise<User> {
    const expiryDate = calculatePremiumExpiryDate(days);

    const premiumUser: User = {
      phoneNumber,
      name: name || "Usuario Premium",
      rank: Rank.PREMIUM,
      premiumExpiresAt: expiryDate,
    };

    await this.users.upsertPremiumUser(premiumUser);
    return premiumUser;
  }
}
