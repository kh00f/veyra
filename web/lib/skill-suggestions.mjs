// Read-only reuse of the existing CLI skill loader and router. No agent loop,
// provider, tool registry or tool implementation is imported or executed here.
// Deployment-managed skills remain on disk and are loaded on each request.
let loader;
export async function suggestSkill(task) {
  // Lazy import keeps the public site available if TypeScript support or skill
  // files are missing. Node's type stripping is enabled in web start scripts.
  loader ??= import('../../src/skills/loader.ts');
  const {loadSkills,routeSkill}=await loader;
  const skills=loadSkills();
  if (!Array.isArray(skills) || !skills.length) throw new Error('Skill catalogue unavailable');
  const skill=routeSkill(task,skills);
  if (!skill) return null;
  // Only return bounded metadata, not the skill prompt, paths or tool list.
  if (typeof skill.id!=='string' || skill.id.length>200 || typeof skill.name!=='string' || skill.name.length>200 || typeof skill.category!=='string' || skill.category.length>100) throw new Error('Invalid skill metadata');
  return {id:skill.id,name:skill.name,category:skill.category};
}
