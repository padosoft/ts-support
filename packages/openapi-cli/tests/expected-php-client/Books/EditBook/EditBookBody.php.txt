<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books\EditBook;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\ListOf;
use Padosoft\OpenApi\Data\MapOf;
use Padosoft\OpenApi\Data\Missing;
use Padosoft\OpenApi\Data\Wire;

final readonly class EditBookBody implements Data
{
    /**
     * @param  list<string>|Missing  $tags
     * @param  array<string, ?string>|Missing  $labels
     */
    public function __construct(
        public string|Missing $title = Missing::Value,
        public string|Missing|null $subtitle = Missing::Value,
        #[ListOf('string')]
        public array|Missing $tags = Missing::Value,
        #[Wire('published_on')]
        public string|Missing|null $publishedOn = Missing::Value,
        #[MapOf('string')]
        public array|Missing $labels = Missing::Value,
    ) {}
}
