/* 生活化姿勢已改由 sprite sheet 統一時鐘繪製（spa_ai_sprite.js），此檔保留相容介面。 */
window.__LIFE_IMG={};window.__POSE_STILL={};
(function(){try{if(window.__lifeRefresh)window.__lifeRefresh();
 ['boss','maomao','gpt'].forEach(function(id){var p=window.__poseOf&&window.__poseOf(id);if(p)window.__syncAvatarSrc(id,null,p.kind,p.label,p.poseKey);});
}catch(e){}})();
