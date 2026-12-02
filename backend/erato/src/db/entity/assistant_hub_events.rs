use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Eq)]
#[sea_orm(table_name = "assistant_hub_events")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub assistant_hub_assistant_id: Uuid,
    pub version_id: Option<Uuid>,
    pub action: String,
    pub actor_user_id: Uuid,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::assistant_hub_assistant_versions::Entity",
        from = "Column::VersionId",
        to = "super::assistant_hub_assistant_versions::Column::Id"
    )]
    Version,
}
impl Related<super::assistant_hub_assistant_versions::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::Version.def()
    }
}
impl ActiveModelBehavior for ActiveModel {}
