// ---------------------------------------------------------------------------
// GlobalUsings.cs
// Project-wide using directives and aliases.
// ---------------------------------------------------------------------------

global using System;
global using System.Collections.Generic;
global using System.Collections.Immutable;
global using FatedToDie.Common;

// SkillName is a plain string. Skills are NOT a fixed enum in this codebase
// — see Models/Skills.cs header for the reasoning (homebrew/specialization
// support). This alias exists purely for readability at call sites.
global using SkillName = string;
