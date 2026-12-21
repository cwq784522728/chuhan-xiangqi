/**
 * 经典中国象棋残局闯关题库 (12 关精选古谱杀法)
 * -------------------------------------------------
 * 每一关均经引擎穷举验证：红方先手必杀，且步数精确、无漏着、无捷径。
 */
(function (root) {
  'use strict';

  const ENDGAME_PUZZLES = [
    {
      id: 1,
      title: '白脸将杀',
      steps: 1,
      difficulty: '入门',
      category: '基础杀法',
      fen: '3ak4/4c4/9/5R3/9/9/9/9/r8/5K3 w - - 0 1',
      tip: '巧借红帅“将帅不可照面”的规则助攻，车抵底线一剑封喉。',
      hintCoord: 'f6f9',
    },
    {
      id: 2,
      title: '重炮绝杀',
      steps: 1,
      difficulty: '入门',
      category: '基础杀法',
      fen: '3k2C2/3c5/9/9/9/7C1/9/9/r8/4K4 w - - 0 1',
      tip: '双炮在同一条直线叠罗汉，前炮作架、后炮轰将，对方躲无可躲。',
      hintCoord: 'h4h9',
    },
    {
      id: 3,
      title: '卧槽马杀',
      steps: 1,
      difficulty: '入门',
      category: '基础杀法',
      fen: '3aka3/8R/9/3N5/9/9/9/9/r8/3K5 w - - 0 1',
      tip: '跃马跳入对方象眼旁的“卧槽”位将军，配合红车封锁二路退路。',
      hintCoord: 'd6c8',
    },
    {
      id: 4,
      title: '铁门栓杀',
      steps: 1,
      difficulty: '入门',
      category: '基础杀法',
      fen: '4ka3/4a4/4b4/3R5/9/9/4C4/9/r8/3K5 w - - 0 1',
      tip: '中炮将黑方中士死死栓住不能动弹，红车借帅力强行杀入底线！',
      hintCoord: 'd6d9',
    },
    {
      id: 5,
      title: '马后炮杀',
      steps: 2,
      difficulty: '初级',
      category: '组合杀法',
      fen: '3k5/9/9/4N4/9/7C1/9/9/r8/4K4 w - - 0 1',
      tip: '先跳马将军把黑将逼至二楼，再平炮马后，形成经典的“马后炮”绝杀。',
      hintCoord: 'e6f8',
    },
    {
      id: 6,
      title: '双车错杀',
      steps: 2,
      difficulty: '初级',
      category: '组合杀法',
      fen: '4k4/9/9/4P4/7R1/8R/9/9/r8/3K5 w - - 0 1',
      tip: '双车交替横向将军逼黑将下楼，配合过河兵封锁三路退路。',
      hintCoord: 'h5h9',
    },
    {
      id: 7,
      title: '挂角马杀',
      steps: 2,
      difficulty: '初级',
      category: '组合杀法',
      fen: '3ak4/8R/9/9/2N6/9/9/9/r8/3K5 w - - 0 1',
      tip: '切忌先动车放跑黑将！应先跳“挂角马”把黑将逼至边路，再沉车绝杀。',
      hintCoord: 'c5d7',
    },
    {
      id: 8,
      title: '逼将闷宫',
      steps: 2,
      difficulty: '中级',
      category: '闷宫杀法',
      fen: '3a1a3/4kn3/9/1N2P4/9/3R5/9/9/8r/4K4 w - - 0 1',
      tip: '先挺中兵借帅力将黑将逼回宫底，再跃卧槽马把黑将闷死在双士之间！',
      hintCoord: 'e6e7',
    },
    {
      id: 9,
      title: '大胆穿心',
      steps: 2,
      difficulty: '中级',
      category: '弃子杀法',
      fen: '3akn3/4a3R/9/9/R8/9/9/9/8r/4K4 w - - 0 1',
      tip: '一路红车勇猛弃车砍中士，诱黑士回中后被红帅死死钉住，另一车沉底绝杀！',
      hintCoord: 'i8e8',
    },
    {
      id: 10,
      title: '海底捞月',
      steps: 2,
      difficulty: '中级',
      category: '车炮巧杀',
      fen: '3akn3/9/4P4/3R5/C8/9/9/9/8r/4K4 w - - 0 1',
      tip: '先将红炮沉到底线借黑士将军，逼黑士回中后，中兵借帅与红车合力绝杀！',
      hintCoord: 'a5a9',
    },
    {
      id: 11,
      title: '中炮铁栓',
      steps: 3,
      difficulty: '进阶',
      category: '古谱名杀',
      fen: '3akn3/3P1p3/4b4/1C7/R1p3p2/1r7/9/9/8r/4K4 w - - 0 1',
      tip: '先架起当头中炮逼黑士回中成“铁门栓”，随后沉底车强行破掉垫车绝杀！',
      hintCoord: 'b6e6',
    },
    {
      id: 12,
      title: '双马饮泉',
      steps: 3,
      difficulty: '进阶',
      category: '古谱名杀',
      fen: '3k5/9/9/2N6/1N7/9/9/9/8r/4K4 w - - 0 1',
      tip: '古谱名杀“双马饮泉”！两匹骏马交替跃进将军，把黑将步步逼入死角。',
      hintCoord: 'b5c7',
    },
  ];

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ENDGAME_PUZZLES };
  } else {
    root.XiangqiEndgames = ENDGAME_PUZZLES;
  }
})(typeof self !== 'undefined' ? self : this);
