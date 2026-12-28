import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { arrows } from "../tests/fixtures/minis.ts";
import { site, url } from "./local.mjs";

const client = new ConvexHttpClient(url);
const code = await client.mutation(api.rooms.create, { puzzle: arrows });
console.log("Open this local puzzle in two browsers to play together.");
console.log(site + "/room/" + code);
