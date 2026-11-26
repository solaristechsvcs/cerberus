import { Guild } from "discord.js";
export interface MessageTemplateContext {
 guild?: Pick<Guild,"id"|"name"|"memberCount">;
 user?: {id:string;username?:string};
 serverNames?: string[];
}
export function formatMessage(text:string,context:MessageTemplateContext,limit=4096):string {
 const {guild,user,serverNames}=context;
 const values:Record<string,string|undefined>={
 server:guild?.name??serverNames?.join(", "),serverID:guild?.id,
 memberCount:guild?String(guild.memberCount):undefined,
 user:user?"<@"+user.id+">":undefined,username:user?.username,userID:user?.id
 };
 return text.replace(/\{(server|serverID|memberCount|user|username|userID|#\d{15,22}|@&?\d{15,22})\}/g,(match,key:string)=>{
  if(key.startsWith("#"))return "<"+key+">";
  if(key.startsWith("@"))return "<"+(key.startsWith("@&")?key:"@&"+key.slice(1))+">";
  return values[key]??match;
 }).slice(0,limit);
}
