import User from "../models/User.js";
import type { IMessage } from "../models/Message.js";
import mongoose from "mongoose";
import { Request, Response } from "express";
import { AuthRequest } from "../types/AuthRequest.js";
import { getServerError } from "../utils/serverError.js";
import cloudinary from "../utils/cloudinary.js";
import { convertToDataUri } from "../utils/convertToDataUri.js";
import { eAxios } from "../utils/axios.js";
import { app } from "../utils/firebase.js";
import { getAuth } from "firebase-admin/auth";
import redisConnect from "../config/redis_connect.js";
import { userInfoCacheKey } from "../utils/userInfoCacheKey.js";
import Contacts from "../models/Contacts.js";
import { findChatListRows } from "./activeContactQuery.js";
import Conversation from "../models/Conversation.js";
import { invitationInviter } from "../utils/chatInvitation.js";
import { canModerate } from "../middlewares/moderationAccess.js";
interface RegistrationFiles {
  pic?: Express.Multer.File[];
  banner?: Express.Multer.File[];
}
export const newUser = async (req: Request, res: Response) => {
  try {
    const { token, name, email, bio, phone, phoneCode, invitation } = req.body;
    const files = req.files as unknown as RegistrationFiles;
    const pic = files?.pic?.[0] || null;
    const banner = files?.banner?.[0] || null;
    if (!token) {
      return res.status(400).json({ message: "Invalid OTP" });
    }
    if (!phone || !phoneCode) {
      return res
        .status(400)
        .json({ message: "Phone and Country code required" });
    }
    if (!name || !email) {
      return res.status(400).json({ message: "Both name and email requires" });
    }
    if (bio && bio.length > 120) {
      return res.status(400).json({ message: "Keep Bio within 120 letters" });
    }
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ message: "Invalid Email ID" });
    }

    const decoded = await getAuth(app).verifyIdToken(token);
    const uid = decoded.uid;
    const phoneNumber = decoded.phone_number;

    if (phoneNumber !== `${phoneCode + phone}`) {
      return res.status(404).json({
        message: "Try again with same mobile number",
      });
    }
    const inviterId = invitationInviter(invitation, phoneNumber);
    if (invitation !== undefined && !inviterId) {
      return res.status(400).json({
        message: "This invitation has expired, is invalid, or was sent to a different number.",
      });
    }
    const ExistingUser = await User.findOne({
      $or: [{ fid: uid }, { phone, phoneCode }, { email }],
    });
    if (ExistingUser && ExistingUser.email == email) {
      return res.status(403).json({
        message:
          "Sorry, but this Email is Used by some other existing Account, Try with another Email",
      });
    }
    if (ExistingUser) {
      const continueLogin = await eAxios.post("api/auth/login", {
        token,
      });
      return res.status(continueLogin.status).json(continueLogin.data);
    }
    let picUrl = null;
    let bannerUrl = null;
    if (pic) {
      const uri = convertToDataUri(pic);
      const upload = await cloudinary.uploader.upload(uri, {
        folder: `${process.env.ROOT}/profile/${phoneCode + phone}/pic`,
      });
      picUrl = upload.secure_url;
    }
    if (banner) {
      const uri = convertToDataUri(banner);
      const upload = await cloudinary.uploader.upload(uri, {
        folder: `${process.env.ROOT}/profile/${phoneCode + phone}/banner`,
      });
      bannerUrl = upload.secure_url;
    }
    const profile = {
      fid: uid,
      name,
      email,
      bio,
      phone,
      phoneCode,
      fullPhone: phoneCode + phone,
      pic: picUrl,
      banner: bannerUrl,
    };
    let invitedChatId: string | undefined;
    if (inviterId) {
      invitedChatId = await mongoose.connection.transaction(async (session) => {
        const inviter = await User.exists({ _id: inviterId }).session(session);
        const [newUser] = await User.create([profile], { session });
        if (!inviter) return;
        const participants = [inviterId, newUser._id].sort((a, b) => String(a).localeCompare(String(b)));
        await Conversation.create([{
          participants,
          invitedBy: inviterId,
          hiddenFor: [inviterId],
        }], { session });
        return inviterId.toString();
      });
    } else {
      await User.create(profile);
    }
    return res.status(201).json({ message: "Welcome!", tk: token, invitedChatId });
  } catch (error) {
    getServerError(res, error, "newUser Controller", "Failed to Verify OTP");
  }
};
export const getUser = async (req: AuthRequest, res: Response) => {
  return res.status(200).json({ user: { ...req.user, canModerate: canModerate(String(req.user!._id)) } });
};
export const getUserMeta = async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const fromRedis = await redisConnect.get(userInfoCacheKey(String(id)));
  let getUser: { phoneCode: string; phone: string } | null = null;
  if (fromRedis) {
    getUser = JSON.parse(fromRedis);
  } else {
    const UserData = await User.findById(id).lean();
    if (!UserData) {
      return res.redirect("/");
    }
    await redisConnect.set(
      userInfoCacheKey(String(UserData._id)),
      JSON.stringify(UserData),
      "EX",
      7 * 24 * 60 * 60,
    );
    getUser = UserData;
  }
  return res.status(200).json({
    sender: `${req.user!.phoneCode + req.user!.phone}`,
    receiver: getUser ? `${getUser.phoneCode + getUser.phone}` : "unKnown",
  });
};
export const getAllUsers = async (req: AuthRequest, res: Response) => {
  try {
    const users = await User.find({
      _id: {
        $ne: req.user?._id!,
      },
    })
      .select("__id name")
      .lean();
    console.log("Got all Users");
    return res.status(200).json({ message: "Got all Users", data: users });
  } catch (error) {
    console.error("Error from getAllUsers Controller : ", error);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

export const getContacts = async (req: AuthRequest, res: Response) => {
  try {
    const userContacts = await Contacts.find({ userId: req.user?._id })
      .select("name email phoneCode phone pic banner fullPhone")
      .lean();
    const contactMap = new Map<string, (typeof userContacts)[number]>();
    const notMemberContactNumber = new Set<string>();

    for (let i = 0; i < userContacts.length; i++) {
      const contact = userContacts[i];
      if (contact.fullPhone) {
        contactMap.set(contact.fullPhone, contact);
        notMemberContactNumber.add(contact.fullPhone);
      }
    }

    const registeredUsers =
      notMemberContactNumber.size > 0
        ? await User.find({
            fullPhone: { $in: Array.from(notMemberContactNumber) },
          })
            .select("name pic fullPhone")
            .lean()
        : [];
    const memberContactNumber = new Set<string>();
    const members = [];

    for (let i = 0; i < registeredUsers.length; i++) {
      const appUser = registeredUsers[i];
      const phone = appUser.fullPhone;
      if (phone) {
        memberContactNumber.add(phone);
        notMemberContactNumber.delete(phone);
        const savedContact = contactMap.get(phone);
        members.push({
          _id: appUser._id,
          fullPhone: appUser.fullPhone,
          name: savedContact?.name || appUser.name,
          pic: appUser.pic || savedContact?.pic,
          member: true,
        });
      }
    }

    const notMembers = [];
    for (const phone of notMemberContactNumber) {
      const savedContact = contactMap.get(phone);
      if (savedContact) {
        notMembers.push({
          _id: savedContact._id,
          fullPhone: savedContact.fullPhone,
          name: savedContact?.name || savedContact.fullPhone,
          pic: savedContact.pic,
          member: false,
        });
      }
    }

    const sortedContacts = [...members, ...notMembers].sort((a, b) => {
      const nameA = a.name?.trim() || "";
      const nameB = b.name?.trim() || "";
      if (!nameA && !nameB) return 0;
      if (!nameA) return 1;
      if (!nameB) return -1;
      return nameA.localeCompare(nameB);
    });
    return res.status(200).json(sortedContacts);
  } catch (error) {
    getServerError(res, error, "getContact Controller");
  }
};

export const getActiveContacts = async (req: AuthRequest, res: Response) => {
  type ContactType = {
    _id: string;
    name: string;
    pic: string | null;
    fullPhone: string;
    saved?: boolean;
    lastSeen?: Date;
  };

  const getLastMessage = (
    message: IMessage | undefined,
    userId: mongoose.Types.ObjectId,
    updatedAt: Date,
  ) => {

    const emptyMessage = {
      _id: `start chatting - ${userId}`,
      sender_id: "start chatting",
      receiver_id: "start chatting",
      content: "start chatting...",
      seen: "start chatting",
      attachments: [],
      deletedFor: true,
      createdAt: updatedAt,
    };

    if (!message || message.deletedForEveryone) {
      return emptyMessage;
    }

    const isInTrash = message.inTrash?.some((id) => id.equals(userId)) ?? false;

    if (isInTrash) {
      return emptyMessage;
    }

    const isDeletedFor =
      message.deletedFor?.some((id) => id.equals(userId)) ?? false;

    const { inTrash, deletedForEveryone, deletedFor, ...other } = message;

    if (isDeletedFor) {
      return {
        ...other,
        content: "This message was deleted",
        attachments: [],
        deletedFor: true,
      };
    }

    return {
      ...other,
      deletedFor: false,
    };
  };
  try {
    const userReq = req.user!;
    const userId = new mongoose.Types.ObjectId(userReq._id);
    const userIdString = userId.toString();

    const rows = await findChatListRows(userId);
    const result = new Map<string, object>();

    for (const row of rows) {
      const populatedContact = row.contact;

      // Handle self-conversations.
      const isSelfConversation = !populatedContact;
      let contact: ContactType;

      if (isSelfConversation) {
        contact = {
          _id: userIdString,
          fullPhone: `${userReq.phoneCode + userReq.phone}`,
          lastSeen: userReq.lastSeen,
          name: `${userReq.phoneCode} ${userReq.phone} (You)`,
          pic: userReq.pic,
        };
      } else {
        const savedContact = row.savedContact;
        contact = {
          _id: populatedContact._id.toString(),
          fullPhone: populatedContact.fullPhone,
          lastSeen: populatedContact.lastSeen,
          name: savedContact?.name || populatedContact.fullPhone,
          saved: Boolean(savedContact),
          pic: savedContact ? populatedContact.pic || null : null,
        };
      }
      // Prevent duplicate contacts.
      if (result.has(contact._id)) continue;

      const lastMessage = getLastMessage(row.lastMessage, userId, row.updatedAt);

      result.set(contact._id, {
        ...contact,
        unread: row.unread,
        lastMessage,
      });
    }

    return res.status(200).json([...result.values()]);
  } catch (error) {
    return getServerError(res, error, "getActiveContacts Controller");
  }
};
