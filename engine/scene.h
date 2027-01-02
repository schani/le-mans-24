// What the renderer wants to know beyond the polygons (scene.cpp).
#pragma once
extern u32 *const sideNotes; // one word for every 32 bytes of main memory: `sideOf` for polygon parameters that wait there until they are sent
u32 sideOf(const u32 *s); // for a corner: its normal; for a header: number and kind of the object that is being drawn
u32 objectKind(u32 side), objectNode(u32 side), objectColour(u32 side); void sceneBegin(); bool sceneSkipped();
