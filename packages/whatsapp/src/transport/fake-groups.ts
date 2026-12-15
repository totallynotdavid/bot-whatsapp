import type { ChatRef, GroupManagement, UserRef } from "./index";

export interface FakeMember {
  readonly user: UserRef;
  readonly isAdmin: boolean;
}

export interface FakeGroup {
  readonly chat: ChatRef;
  name: string;
  members: FakeMember[];
}

// A change the group state does not show.
export interface FakeGroupChange {
  readonly chat: ChatRef;
  readonly call: "describe" | "setPicture" | "configure" | "inviteLink";
  readonly value: unknown;
}

export function createFakeGroupManagement(options: {
  readonly groups: Map<string, FakeGroup>;
  readonly changes: FakeGroupChange[];
  readonly chat: (name: string) => ChatRef;
  readonly self: UserRef;
}): GroupManagement {
  const { groups, changes, self } = options;

  const group = (chat: ChatRef) => {
    const found = groups.get(chat.id);
    if (!found) throw new Error(`${chat.id} is not a group`);
    return found;
  };

  const record = (
    chat: ChatRef,
    call: FakeGroupChange["call"],
    value: unknown
  ) => {
    group(chat);
    changes.push({ chat, call, value });
  };

  return {
    list: async () =>
      [...groups.values()].map(({ chat, name, members }) => {
        const admins = members.filter((member) => member.isAdmin);
        return {
          chat,
          name,
          size: members.length,
          admins: admins.map((member) => member.user),
          selfIsAdmin: admins.some((member) => member.user.id === self.id),
        };
      }),

    create: async (name, users) => {
      const chat = options.chat(name);
      groups.set(chat.id, {
        chat,
        name,
        members: [
          { user: self, isAdmin: true },
          ...users.map((user) => ({ user, isAdmin: false })),
        ],
      });
      return chat;
    },

    rename: async (chat, name) => {
      group(chat).name = name;
    },

    describe: async (chat, description) => {
      record(chat, "describe", description);
    },

    setPicture: async (chat, image) => {
      record(chat, "setPicture", image);
    },

    configure: async (chat, settings) => {
      record(chat, "configure", settings);
    },

    inviteLink: async (chat, linkOptions) => {
      record(chat, "inviteLink", linkOptions);
      return `https://chat.example/${chat.id}`;
    },

    updateMembers: async (chat, users, action) => {
      const found = group(chat);
      return users.map((user) => {
        const isMember = found.members.some(
          (member) => member.user.id === user.id
        );
        if (isMember === (action === "add")) {
          const reason = isMember ? "already a member" : "not a member";
          return { user, ok: false, reason };
        }
        const others = found.members.filter(
          (member) => member.user.id !== user.id
        );
        found.members =
          action === "remove"
            ? others
            : [...others, { user, isAdmin: action === "promote" }];
        return { user, ok: true };
      });
    },

    leave: async (chat) => {
      group(chat);
      groups.delete(chat.id);
    },
  };
}
